#!/usr/bin/env bun

/**
 * EBS Snapshot Migration Script (Command-Line Mode)
 * 
 * Downloads EBS snapshots to local storage using environment variables.
 */

import { EBSSnapshotMigrator, type ProgressInfo } from "./lib/migrator";

async function migrateSnapshots(): Promise<void> {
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

  console.log(`
╔════════════════════════════════════════════════════════╗
║        AWS EBS SNAPSHOT MIGRATION SCRIPT               ║
╚════════════════════════════════════════════════════════╝
`);
  console.log(`Started at: ${new Date().toISOString()}\n`);

  // Get configuration from environment variables
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
  const destinationPath = process.env.DESTINATION_PATH;
  // Default to serial mode (1) for stability - increase if no rate limit issues
  const concurrency = parseInt(process.env.CONCURRENCY || "1", 10);
  const skipExisting = process.env.SKIP_EXISTING !== "false";
  const deleteAfterDownload = process.env.DELETE_AFTER_DOWNLOAD === "true";

  // Validate required configuration
  if (!region) {
    console.error("❌ Error: AWS_REGION or AWS_DEFAULT_REGION not set\n");
    console.error("Please set your AWS region:");
    console.error("  export AWS_REGION='us-east-1'\n");
    process.exit(1);
  }

  if (!destinationPath) {
    console.error("❌ Error: DESTINATION_PATH not set\n");
    console.error("Please set your destination path:");
    console.error("  export DESTINATION_PATH='/Volumes/MyExternalDrive'\n");
    process.exit(1);
  }

  // Parse snapshot IDs if provided
  const snapshotIds = process.env.SNAPSHOT_IDS
    ? process.env.SNAPSHOT_IDS.split(",").map((id) => id.trim())
    : [];

  // Parse tag filters
  const tags: Record<string, string> = {};
  Object.entries(process.env).forEach(([key, value]) => {
    if (key.startsWith("TAG_") && value) {
      const tagKey = key.substring(4);
      tags[tagKey] = value;
    }
  });

  // Display configuration
  console.log("Configuration:");
  console.log(`  Region: ${region}`);
  console.log(`  Destination: ${destinationPath}`);
  console.log(`  Block concurrency: ${concurrency}`);
  console.log(`  Skip existing: ${skipExisting}`);

  if (snapshotIds.length > 0) {
    console.log(`  Snapshot IDs: ${snapshotIds.join(", ")}`);
  }

  if (Object.keys(tags).length > 0) {
    console.log(`  Tag filters:`);
    Object.entries(tags).forEach(([key, value]) => {
      console.log(`    ${key}=${value}`);
    });
  }

  console.log("");

  try {
    // Create migrator instance
    const migrator = new EBSSnapshotMigrator({
      region,
      destinationPath,
      concurrency,
      skipExisting,
      snapshotIds,
      tags,
    });

    // First, list snapshots to show what will be downloaded
    console.log("📋 Listing EBS snapshots...");
    const snapshots = await migrator.listSnapshots();

    if (snapshots.length === 0) {
      console.log("\n⚠️  No snapshots found matching your criteria.\n");
      console.log("💡 Tips:");
      console.log("  - Check your AWS region");
      console.log("  - Verify snapshot IDs if provided");
      console.log("  - Check tag filters if used");
      console.log("  - Run 'bun run list' to see all snapshots\n");
      process.exit(0);
    }

    console.log(`✅ Found ${snapshots.length} snapshot(s)`);

    // Calculate total size
    const totalSizeGB = snapshots.reduce((sum, s) => sum + (s.VolumeSize || 0), 0);
    console.log(`📦 Total estimated size: ${totalSizeGB.toFixed(2)} GB\n`);

    // Display snapshots
    snapshots.forEach((snapshot, index) => {
      console.log(`  ${index + 1}. ${snapshot.SnapshotId} - ${snapshot.Description || "No description"} (${snapshot.VolumeSize} GB)`);
    });

    console.log("");

    // Start migration
    console.log(`🚀 Starting migration of ${snapshots.length} snapshot(s)...`);
    console.log(`   Destination: ${destinationPath}\n`);

    const startTime = Date.now();
    let lastProgressTime = Date.now();
    
    // Track successfully downloaded snapshots for potential deletion
    const successfullyDownloaded = new Map<string, { sizeGB: number; description?: string }>();

    const result = await migrator.migrate((progress: ProgressInfo) => {
      // Track completed downloads
      if (progress.status === "completed") {
        const snapshot = snapshots.find(s => s.SnapshotId === progress.snapshotId);
        if (snapshot) {
          successfullyDownloaded.set(progress.snapshotId, {
            sizeGB: snapshot.VolumeSize || 0,
            description: snapshot.Description,
          });
        }
      }
      
      // Update progress periodically (avoid too frequent updates)
      const now = Date.now();
      if (now - lastProgressTime < 1000) return;
      lastProgressTime = now;

      const percentage = ((progress.snapshotIndex / progress.totalSnapshots) * 100).toFixed(1);
      const downloadedGB = (progress.bytesDownloaded / 1024 / 1024 / 1024).toFixed(2);
      const totalGB = (progress.totalBytes / 1024 / 1024 / 1024).toFixed(2);
      const speed = progress.speedMBps.toFixed(2);

      process.stdout.write(
        `\r📊 Overall Progress: ${percentage}% | Current: ${progress.currentBlock}/${progress.totalBlocks} blocks | Speed: ${speed} MB/s    `
      );
    });

    // Clear progress line
    console.log("\n");

    // Display results
    console.log("═".repeat(60));
    console.log("╔════════════════════════════════════════════════════════╗");
    console.log("║         EBS SNAPSHOT MIGRATION COMPLETE                ║");
    console.log("╚════════════════════════════════════════════════════════╝");
    console.log(`✅ Successfully downloaded: ${result.snapshotsDownloaded}`);
    console.log(`⏭️  Skipped (already exist): ${result.snapshotsSkipped}`);
    console.log(`❌ Failed: ${result.snapshotsFailed}`);
    console.log(`📦 Total data transferred: ${(result.totalBytes / 1024 / 1024 / 1024).toFixed(2)} GB`);
    console.log(`⏱️  Total time: ${formatDuration(result.durationSeconds)}`);
    
    if (result.totalBytes > 0 && result.durationSeconds > 0) {
      const avgSpeed = result.totalBytes / 1024 / 1024 / result.durationSeconds;
      console.log(`⚡ Average speed: ${avgSpeed.toFixed(2)} MB/s`);
    }
    
    console.log("═".repeat(60));

    if (result.failedSnapshots.length > 0) {
      console.log("\n❌ Failed snapshots:");
      result.failedSnapshots.forEach(({ snapshotId, error }) => {
        console.log(`   - ${snapshotId}: ${error}`);
      });
      console.log("");
    }

    if (!result.success) {
      console.log("\n⚠️  Migration completed with errors. See above for details.\n");
      process.exit(1);
    }

    console.log("\n✨ Migration completed successfully!\n");
    console.log(`📁 Snapshots saved to: ${destinationPath}\n`);

    // Handle deletion if requested
    if (deleteAfterDownload && successfullyDownloaded.size > 0) {
      console.log("⚠️  DELETE_AFTER_DOWNLOAD is enabled");
      console.log("⚠️  Deletion is irreversible! Consider using AWS Recycle Bin for recovery.");
      console.log(`\n📋 Ready to delete ${successfullyDownloaded.size} snapshot(s) from AWS...`);
      
      const snapshotsToDelete = Array.from(successfullyDownloaded.keys());
      const deleteResult = await migrator.deleteSnapshots(snapshotsToDelete, successfullyDownloaded);
      
      console.log("");
      if (deleteResult.deleted.length > 0) {
        console.log(`✅ Successfully deleted ${deleteResult.deleted.length} snapshot(s)`);
      }
      if (deleteResult.failed.length > 0) {
        console.log(`⚠️  Failed to delete ${deleteResult.failed.length} snapshot(s):`);
        deleteResult.failed.forEach((failure) => {
          console.log(`   - ${failure.snapshotId}: ${failure.error}`);
        });
      }
      console.log("");
    }

  } catch (error: any) {
    console.error("\n❌ Migration failed:", error.message);
    console.error("\n💡 Troubleshooting:");
    console.error("  - Check your AWS credentials");
    console.error("  - Verify IAM permissions (ebs:*, ec2:DescribeSnapshots)");
    console.error("  - Ensure destination path is writable");
    console.error("  - Check network connectivity");
    
    if (error.message.includes("archive tier")) {
      console.error("  - Archive tier snapshots must be restored first:");
      console.error("    aws ebs restore-snapshot-tier --snapshot-id <snapshot-id>");
    }
    
    if (error.message.includes("Rate limited")) {
      console.error("  - AWS rate limit hit - reduce concurrency or wait a moment");
    }
    
    console.error("");
    process.exit(1);
  }
}

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hours > 0) {
    return `${hours}h ${minutes}m ${secs}s`;
  } else if (minutes > 0) {
    return `${minutes}m ${secs}s`;
  } else {
    return `${secs}s`;
  }
}

// Run the migration
migrateSnapshots().catch((error) => {
  console.error("\n💥 Fatal error:", error);
  process.exit(1);
});

