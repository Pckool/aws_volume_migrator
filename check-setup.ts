#!/usr/bin/env bun

/**
 * Setup Validation Script
 * 
 * Checks that everything is configured correctly before running the migration.
 */

import { EC2Client, DescribeSnapshotsCommand } from "@aws-sdk/client-ec2";
import { EBSClient, ListSnapshotBlocksCommand } from "@aws-sdk/client-ebs";
import { existsSync, statfsSync } from "fs";

interface CheckResult {
  passed: boolean;
  message: string;
}

async function checkSetup(): Promise<void> {
  console.log(`
╔════════════════════════════════════════════════════════╗
║           SETUP VALIDATION CHECKER                     ║
╚════════════════════════════════════════════════════════╝
`);

  const checks: CheckResult[] = [];

  // Check 1: AWS Credentials
  console.log("🔍 Checking AWS credentials...");
  const hasAccessKey = !!process.env.AWS_ACCESS_KEY_ID;
  const hasSecretKey = !!process.env.AWS_SECRET_ACCESS_KEY;
  const hasRegion = !!(process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION);

  if (hasAccessKey && hasSecretKey && hasRegion) {
    checks.push({
      passed: true,
      message: "✅ AWS credentials found",
    });
  } else {
    const missing = [];
    if (!hasAccessKey) missing.push("AWS_ACCESS_KEY_ID");
    if (!hasSecretKey) missing.push("AWS_SECRET_ACCESS_KEY");
    if (!hasRegion) missing.push("AWS_REGION");

    checks.push({
      passed: false,
      message: `❌ Missing AWS credentials: ${missing.join(", ")}`,
    });
  }

  // Check 2: AWS Region
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "";
  if (region) {
    checks.push({
      passed: true,
      message: `✅ AWS Region: ${region}`,
    });
  } else {
    checks.push({
      passed: false,
      message: "❌ AWS Region not set",
    });
  }

  // Check 3: Can connect to AWS
  if (hasAccessKey && hasSecretKey && hasRegion) {
    console.log("🔍 Testing AWS connection...");
    try {
      const ec2Client = new EC2Client({ region });
      const command = new DescribeSnapshotsCommand({
        OwnerIds: ["self"],
        MaxResults: 1,
      });
      await ec2Client.send(command);
      checks.push({
        passed: true,
        message: "✅ Successfully connected to AWS",
      });
    } catch (error: any) {
      checks.push({
        passed: false,
        message: `❌ Failed to connect to AWS: ${error.message}`,
      });
    }
  }

  // Check 4: EBS Direct API permissions
  if (hasAccessKey && hasSecretKey && hasRegion) {
    console.log("🔍 Checking EBS Direct API permissions...");
    try {
      const ec2Client = new EC2Client({ region });
      const describeCommand = new DescribeSnapshotsCommand({
        OwnerIds: ["self"],
        MaxResults: 1,
      });
      const response = await ec2Client.send(describeCommand);

      if (response.Snapshots && response.Snapshots.length > 0) {
        const snapshotId = response.Snapshots[0].SnapshotId!;

        try {
          const ebsClient = new EBSClient({ region });
          const listCommand = new ListSnapshotBlocksCommand({
            SnapshotId: snapshotId,
            MaxResults: 1,
          });
          await ebsClient.send(listCommand);

          checks.push({
            passed: true,
            message: "✅ EBS Direct API permissions verified",
          });
        } catch (ebsError: any) {
          checks.push({
            passed: false,
            message: `❌ Missing EBS Direct API permissions: ${ebsError.message}`,
          });
        }
      } else {
        checks.push({
          passed: true,
          message: "⚠️  No snapshots found to test EBS Direct API (permissions likely OK)",
        });
      }
    } catch (error: any) {
      checks.push({
        passed: false,
        message: `❌ Cannot test EBS permissions: ${error.message}`,
      });
    }
  }

  // Check 5: Destination path
  console.log("🔍 Checking destination path...");
  const destPath = process.env.DESTINATION_PATH || "";
  if (destPath) {
    if (existsSync(destPath)) {
      try {
        const stats = statfsSync(destPath);
        const freeSpace = (stats.bavail * stats.bsize) / (1024 * 1024 * 1024); // GB

        checks.push({
          passed: true,
          message: `✅ Destination path exists: ${destPath}`,
        });

        checks.push({
          passed: freeSpace > 10,
          message:
            freeSpace > 10
              ? `✅ Free space: ${freeSpace.toFixed(2)} GB`
              : `⚠️  Low disk space: ${freeSpace.toFixed(2)} GB (consider freeing up space)`,
        });
      } catch (error) {
        checks.push({
          passed: false,
          message: `❌ Cannot check disk space for: ${destPath}`,
        });
      }
    } else {
      checks.push({
        passed: false,
        message: `❌ Destination path does not exist: ${destPath}`,
      });
    }
  } else {
    checks.push({
      passed: false,
      message: "❌ DESTINATION_PATH not set",
    });
  }

  // Check 6: Bun version
  console.log("🔍 Checking Bun version...");
  const bunVersion = Bun.version;
  checks.push({
    passed: true,
    message: `✅ Bun version: ${bunVersion}`,
  });

  // Print results
  console.log("\n" + "═".repeat(60));
  console.log("                    RESULTS");
  console.log("═".repeat(60) + "\n");

  checks.forEach((check) => {
    console.log(check.message);
  });

  const allPassed = checks.every((check) => check.passed);
  const warningsOnly = checks.filter((check) => !check.passed && check.message.includes("⚠️")).length === checks.filter((check) => !check.passed).length;

  console.log("\n" + "═".repeat(60));

  if (allPassed) {
    console.log(`
✨ All checks passed! You're ready to migrate.

Run the migration with:
  bun run migrate

Or list snapshots first:
  bun run list
`);
  } else if (warningsOnly) {
    console.log(`
⚠️  Setup has some warnings but should work.

Run the migration with:
  bun run migrate
`);
  } else {
    console.log(`
❌ Some checks failed. Please fix the issues above.

Need help? See QUICKSTART.md or README.md
`);
    process.exit(1);
  }
}

checkSetup().catch((error) => {
  console.error("\n💥 Validation failed:", error);
  process.exit(1);
});


