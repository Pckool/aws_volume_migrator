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
  // Set up global error handlers for better diagnostics
  process.on('unhandledRejection', (reason: any, promise: Promise<any>) => {
    console.error('\n❌ UNHANDLED PROMISE REJECTION:');
    console.error('Reason:', reason);
    console.error('Promise:', promise);
    if (reason?.stack) {
      console.error('Stack:', reason.stack);
    }
    process.exit(1);
  });

  process.on('uncaughtException', (error: Error) => {
    console.error('\n❌ UNCAUGHT EXCEPTION:');
    console.error('Error:', error.message);
    console.error('Stack:', error.stack);
    process.exit(1);
  });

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
  const snapshotOptions = snapshots.map((snapshot) => {
    const storageTier = snapshot.StorageTier || "standard";
    const tierBadge = storageTier === "archive" ? "❄️ ARCHIVE" : "💾";
    const date = snapshot.StartTime?.toISOString().split("T")[0] || "unknown";
    
    return {
      value: snapshot.SnapshotId!,
      label: `${tierBadge} ${snapshot.Description || snapshot.SnapshotId} - ${snapshot.VolumeSize}GB (${date})`,
      hint: `${snapshot.SnapshotId} | ${storageTier}`,
    };
  });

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
  
  // Check for archived snapshots
  const archivedSnapshots = selectedSnapshots.filter(
    (s) => (s.StorageTier || "standard") === "archive"
  );

  clack.log.success(
    `${selectedSnapshots.length} snapshot(s) selected, Total size: ${totalSizeGB.toFixed(2)} GB`
  );
  
  if (archivedSnapshots.length > 0) {
    clack.log.warning(
      `⚠️  ${archivedSnapshots.length} archived snapshot(s) detected! These must be restored before download (up to 72 hours).`
    );
    clack.log.info(
      "You may need to restore them first using AWS Console or CLI."
    );
  }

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
    message: "Select download concurrency (higher = faster but may hit AWS rate limits)",
    options: [
      { value: 1, label: "Serial (1) - One at a time, safest (recommended for testing)" },
      { value: 2, label: "Low (2) - Very safe, slower" },
      { value: 3, label: "Medium (3) - Balanced (default)" },
      { value: 5, label: "High (5) - Faster, may hit rate limits" },
      { value: 8, label: "Very High (8) - Maximum speed, high risk of rate limits" },
    ],
    initialValue: 1, // Default to serial mode for stability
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

    // Track successfully downloaded snapshots
    const successfullyDownloaded = new Map<string, { sizeGB: number; description?: string }>();
    
    const result = await migrator.migrate((progress: ProgressInfo) => {
      // Progress updates are handled by the migrator's console output
      if (progress.status === "completed") {
        const snapshot = selectedSnapshots.find(s => s.SnapshotId === progress.snapshotId);
        if (snapshot) {
          successfullyDownloaded.set(progress.snapshotId, {
            sizeGB: snapshot.VolumeSize || 0,
            description: snapshot.Description,
          });
        }
      }
    });

    console.log("");

    if (result.success) {
      clack.outro("✅ Migration completed successfully!");
      
      // Prompt for snapshot deletion if any were successfully downloaded
      if (successfullyDownloaded.size > 0) {
        console.log("");
        clack.log.info("Snapshot deletion");
        clack.log.warning("⚠️  Deletion is irreversible! Consider using AWS Recycle Bin for recovery.");
        
        const deletionOptions = Array.from(successfullyDownloaded.entries()).map(([snapshotId, info]) => {
          const snapshot = selectedSnapshots.find(s => s.SnapshotId === snapshotId);
          const date = snapshot?.StartTime?.toISOString().split("T")[0] || "unknown";
          return {
            value: snapshotId,
            label: `${snapshotId} - ${info.sizeGB}GB (${date})`,
            hint: info.description || snapshotId,
          };
        });

        const snapshotsToDelete = (await clack.multiselect({
          message: "Select snapshots to delete from AWS (use space to select, enter to confirm)",
          options: deletionOptions,
          required: false,
        })) as string[];

        if (clack.isCancel(snapshotsToDelete)) {
          clack.log.info("Deletion cancelled");
        } else if (snapshotsToDelete.length > 0) {
          // Confirm deletion
          const confirmDelete = await clack.confirm({
            message: `⚠️  Are you sure you want to delete ${snapshotsToDelete.length} snapshot(s) from AWS? This cannot be undone!`,
            initialValue: false,
          });

          if (clack.isCancel(confirmDelete) || !confirmDelete) {
            clack.log.info("Deletion cancelled");
          } else {
            console.log("");
            clack.log.info(`Deleting ${snapshotsToDelete.length} snapshot(s) from AWS...`);
            
            const deleteResult = await migrator.deleteSnapshots(snapshotsToDelete, successfullyDownloaded);
            
            console.log("");
            if (deleteResult.deleted.length > 0) {
              clack.log.success(`✅ Successfully deleted ${deleteResult.deleted.length} snapshot(s)`);
            }
            if (deleteResult.failed.length > 0) {
              clack.log.warning(`⚠️  Failed to delete ${deleteResult.failed.length} snapshot(s)`);
              deleteResult.failed.forEach((failure) => {
                console.log(`    - ${failure.snapshotId}: ${failure.error}`);
              });
            }
          }
        } else {
          clack.log.info("No snapshots selected for deletion");
        }
      }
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

