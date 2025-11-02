#!/usr/bin/env bun

/**
 * Interactive EBS Snapshot Migration Tool
 * 
 * Beautiful CLI interface for migrating EBS snapshots to local storage.
 */

import * as clack from "@clack/prompts";
import { EBSSnapshotMigrator, type ProgressInfo } from "./lib/migrator";
import { EC2Client, DescribeSnapshotsCommand } from "@aws-sdk/client-ec2";
import { existsSync, statfsSync } from "fs";
import { homedir } from "os";
import { join } from "path";

interface RegionOption {
  value: string;
  label: string;
}

const AWS_REGIONS: RegionOption[] = [
  { value: "us-east-1", label: "US East (N. Virginia)" },
  { value: "us-east-2", label: "US East (Ohio)" },
  { value: "us-west-1", label: "US West (N. California)" },
  { value: "us-west-2", label: "US West (Oregon)" },
  { value: "eu-west-1", label: "Europe (Ireland)" },
  { value: "eu-west-2", label: "Europe (London)" },
  { value: "eu-central-1", label: "Europe (Frankfurt)" },
  { value: "ap-southeast-1", label: "Asia Pacific (Singapore)" },
  { value: "ap-southeast-2", label: "Asia Pacific (Sydney)" },
  { value: "ap-northeast-1", label: "Asia Pacific (Tokyo)" },
];

async function main(): Promise<void> {
  console.clear();

  clack.intro("🚀 EBS Snapshot Migration Tool");

  // Step 1: Check AWS credentials
  const hasCredentials =
    process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY;

  if (!hasCredentials) {
    clack.log.error("AWS credentials not found!");
    clack.log.info("Please set your AWS credentials:");
    clack.log.info("  export AWS_ACCESS_KEY_ID='your-key'");
    clack.log.info("  export AWS_SECRET_ACCESS_KEY='your-secret'");
    clack.outro("❌ Setup incomplete");
    process.exit(1);
  }

  // Step 2: Select AWS region
  const defaultRegion = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1";
  
  const region = (await clack.select({
    message: "Select AWS region",
    options: AWS_REGIONS,
    initialValue: defaultRegion,
  })) as string;

  if (clack.isCancel(region)) {
    clack.cancel("Operation cancelled");
    process.exit(0);
  }

  // Step 3: Fetch snapshots
  const s = clack.spinner();
  s.start("Fetching snapshots from AWS...");

  let snapshots;
  try {
    const ec2Client = new EC2Client({ region });
    const command = new DescribeSnapshotsCommand({ OwnerIds: ["self"] });
    const response = await ec2Client.send(command);
    snapshots = response.Snapshots || [];
    s.stop(`Found ${snapshots.length} snapshot(s)`);
  } catch (error: any) {
    s.stop("Failed to fetch snapshots");
    clack.log.error(error.message);
    clack.outro("❌ Failed");
    process.exit(1);
  }

  if (snapshots.length === 0) {
    clack.log.warning("No snapshots found in this region");
    clack.outro("✨ Done");
    process.exit(0);
  }

  // Step 4: Select snapshots to download
  const snapshotOptions = snapshots.map((snapshot) => ({
    value: snapshot.SnapshotId!,
    label: `${snapshot.Description || snapshot.SnapshotId} - ${snapshot.VolumeSize}GB (${snapshot.StartTime?.toISOString().split("T")[0]})`,
    hint: snapshot.SnapshotId,
  }));

  const selectedSnapshotIds = (await clack.multiselect({
    message: "Select snapshots to download (use space to select, enter to confirm)",
    options: snapshotOptions,
    required: true,
  })) as string[];

  if (clack.isCancel(selectedSnapshotIds)) {
    clack.cancel("Operation cancelled");
    process.exit(0);
  }

  const selectedSnapshots = snapshots.filter((s) =>
    selectedSnapshotIds.includes(s.SnapshotId!)
  );
  const totalSizeGB = selectedSnapshots.reduce(
    (sum, s) => sum + (s.VolumeSize || 0),
    0
  );

  clack.log.success(
    `${selectedSnapshots.length} snapshot(s) selected, Total size: ${totalSizeGB.toFixed(2)} GB`
  );

  // Step 5: Detect available drives
  const drives = detectDrives();
  const driveOptions = drives.map((drive) => ({
    value: drive.path,
    label: `${drive.name} - ${drive.freeGB.toFixed(2)} GB free`,
    hint: drive.path,
  }));

  driveOptions.push({
    value: "custom",
    label: "Enter custom path",
    hint: "Type your own path",
  });

  const driveSelection = (await clack.select({
    message: "Select destination drive",
    options: driveOptions,
  })) as string;

  if (clack.isCancel(driveSelection)) {
    clack.cancel("Operation cancelled");
    process.exit(0);
  }

  let destinationBase: string;

  if (driveSelection === "custom") {
    const customPath = (await clack.text({
      message: "Enter custom destination path",
      placeholder: "/path/to/destination",
      validate: (value) => {
        if (!value) return "Path is required";
        if (!existsSync(value)) return "Path does not exist";
        return undefined;
      },
    })) as string;

    if (clack.isCancel(customPath)) {
      clack.cancel("Operation cancelled");
      process.exit(0);
    }

    destinationBase = customPath;
  } else {
    destinationBase = driveSelection;
  }

  // Step 6: Enter folder name
  const folderName = (await clack.text({
    message: "Enter folder name for snapshots",
    placeholder: "ebs-snapshots",
    defaultValue: "ebs-snapshots",
  })) as string;

  if (clack.isCancel(folderName)) {
    clack.cancel("Operation cancelled");
    process.exit(0);
  }

  const destinationPath = join(destinationBase, folderName);

  // Step 7: Select concurrency
  const concurrency = (await clack.select({
    message: "Select download concurrency (higher = faster but more network usage)",
    options: [
      { value: 3, label: "Low (3) - Slower but safer" },
      { value: 5, label: "Medium (5) - Balanced (recommended)" },
      { value: 8, label: "High (8) - Faster" },
      { value: 10, label: "Very High (10) - Maximum speed" },
    ],
    initialValue: 5,
  })) as number;

  if (clack.isCancel(concurrency)) {
    clack.cancel("Operation cancelled");
    process.exit(0);
  }

  // Step 8: Confirmation
  const confirm = await clack.confirm({
    message: "Ready to start migration?",
  });

  if (clack.isCancel(confirm) || !confirm) {
    clack.cancel("Operation cancelled");
    process.exit(0);
  }

  // Display configuration
  clack.log.info("Migration Configuration:");
  clack.log.info(`  Region: ${region}`);
  clack.log.info(`  Snapshots: ${selectedSnapshots.length}`);
  clack.log.info(`  Destination: ${destinationPath}`);
  clack.log.info(`  Concurrency: ${concurrency}`);
  clack.log.info(`  Total size: ${totalSizeGB.toFixed(2)} GB`);

  // Step 9: Execute migration
  clack.outro("✨ Migration started!");

  console.log("");

  try {
    const migrator = new EBSSnapshotMigrator({
      region,
      destinationPath,
      concurrency,
      skipExisting: true,
      snapshotIds: selectedSnapshotIds,
    });

    const result = await migrator.migrate((progress: ProgressInfo) => {
      // Progress updates are handled by the migrator's console output
    });

    console.log("");

    if (result.success) {
      clack.outro("✅ Migration completed successfully!");
    } else {
      clack.outro("⚠️  Migration completed with some errors");
      process.exit(1);
    }
  } catch (error: any) {
    console.log("");
    clack.log.error(`Migration failed: ${error.message}`);
    clack.outro("❌ Failed");
    process.exit(1);
  }
}

function detectDrives(): Array<{ name: string; path: string; freeGB: number }> {
  const drives: Array<{ name: string; path: string; freeGB: number }> = [];

  // Detect external drives (macOS and Linux)
  const volumePaths = ["/Volumes", "/media", "/mnt"];

  volumePaths.forEach((volumePath) => {
    if (existsSync(volumePath)) {
      try {
        const fs = require("fs");
        const subdirs = fs.readdirSync(volumePath);

        subdirs.forEach((subdir: string) => {
          const fullPath = join(volumePath, subdir);
          try {
            const stats = statfsSync(fullPath);
            const freeGB = (stats.bavail * stats.bsize) / (1024 * 1024 * 1024);

            drives.push({
              name: subdir,
              path: fullPath,
              freeGB,
            });
          } catch {
            // Skip if we can't stat the path
          }
        });
      } catch {
        // Skip if we can't read the directory
      }
    }
  });

  // Add current directory
  try {
    const currentPath = process.cwd();
    const stats = statfsSync(currentPath);
    const freeGB = (stats.bavail * stats.bsize) / (1024 * 1024 * 1024);

    drives.push({
      name: "Current directory",
      path: currentPath,
      freeGB,
    });
  } catch {
    // Skip if we can't stat current directory
  }

  return drives;
}

// Run the interactive tool
main().catch((error) => {
  console.error("\n💥 Fatal error:", error);
  process.exit(1);
});

