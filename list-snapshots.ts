#!/usr/bin/env bun

/**
 * List EBS Snapshots Script
 * 
 * Lists all available EBS snapshots with details.
 */

import { EC2Client, DescribeSnapshotsCommand, type Snapshot } from "@aws-sdk/client-ec2";

interface SnapshotInfo {
  id: string;
  description: string;
  size: number;
  state: string;
  created: string;
  tags: Record<string, string>;
}

async function listSnapshots(): Promise<void> {
  console.log(`
╔════════════════════════════════════════════════════════╗
║           EBS SNAPSHOT LISTING TOOL                    ║
╚════════════════════════════════════════════════════════╝
`);

  // Get AWS region
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1";
  console.log(`Region: ${region}\n`);

  // Initialize EC2 client
  const ec2Client = new EC2Client({ region });

  try {
    console.log("🔍 Fetching snapshots from AWS...\n");

    // Build filters
    const filters: any[] = [];
    
    // Filter by tags if provided
    Object.entries(process.env).forEach(([key, value]) => {
      if (key.startsWith("TAG_")) {
        const tagKey = key.substring(4);
        filters.push({
          Name: `tag:${tagKey}`,
          Values: [value],
        });
      }
    });

    // Get snapshots
    const command = new DescribeSnapshotsCommand({
      OwnerIds: ["self"],
      ...(filters.length > 0 && { Filters: filters }),
    });

    const response = await ec2Client.send(command);
    const snapshots = response.Snapshots || [];

    if (snapshots.length === 0) {
      console.log("⚠️  No snapshots found.\n");
      console.log("Make sure:");
      console.log("  - You're in the correct AWS region");
      console.log("  - Your AWS credentials are correct");
      console.log("  - You have snapshots in this account\n");
      return;
    }

    console.log(`✅ Found ${snapshots.length} snapshot(s)\n`);
    console.log("═".repeat(80) + "\n");

    // Calculate total size and count storage tiers
    let totalSize = 0;
    let standardCount = 0;
    let archiveCount = 0;

    // Display snapshots
    snapshots.forEach((snapshot, index) => {
      const id = snapshot.SnapshotId || "N/A";
      const description = snapshot.Description || "No description";
      const size = snapshot.VolumeSize || 0;
      const state = snapshot.State || "unknown";
      const created = snapshot.StartTime?.toISOString() || "N/A";
      const progress = snapshot.Progress || "N/A";
      const storageTier = snapshot.StorageTier || "standard";
      const tierIcon = storageTier === "archive" ? "❄️ " : "💾 ";

      totalSize += size;
      if (storageTier === "archive") {
        archiveCount++;
      } else {
        standardCount++;
      }

      console.log(`📸 Snapshot ${index + 1}/${snapshots.length}`);
      console.log(`   ID: ${id}`);
      console.log(`   Description: ${description}`);
      console.log(`   Size: ${size} GB`);
      console.log(`   Storage Tier: ${tierIcon}${storageTier.toUpperCase()}`);
      console.log(`   State: ${state}`);
      console.log(`   Progress: ${progress}`);
      console.log(`   Created: ${created}`);

      // Display tags
      if (snapshot.Tags && snapshot.Tags.length > 0) {
        console.log(`   Tags:`);
        snapshot.Tags.forEach((tag) => {
          console.log(`     ${tag.Key}: ${tag.Value}`);
        });
      }

      console.log("");
    });

    console.log("═".repeat(80));
    console.log(`\n📊 Summary:`);
    console.log(`   Total snapshots: ${snapshots.length}`);
    console.log(`   💾 Standard tier: ${standardCount}`);
    console.log(`   ❄️  Archive tier: ${archiveCount}`);
    console.log(`   Total storage: ${totalSize} GB (${(totalSize / 1024).toFixed(2)} TB)`);
    console.log(`   Estimated cost: ~$${(totalSize * 0.05).toFixed(2)}/month (standard tier pricing)\n`);
    
    if (archiveCount > 0) {
      console.log(`⚠️  Note: ${archiveCount} snapshot(s) in archive tier`);
      console.log(`   Archive tier snapshots must be restored before download (up to 72 hours)`);
      console.log(`   Archive tier costs ~$0.0125/GB-month (75% cheaper than standard)\n`);
    }

    console.log("💡 To download these snapshots:");
    console.log("   Interactive: bun start");
    console.log("   Command-line: DESTINATION_PATH=/path/to/drive bun run migrate\n");

  } catch (error: any) {
    console.error("\n❌ Error listing snapshots:", error.message);
    
    if (error.name === "CredentialsProviderError") {
      console.error("\n💡 AWS credentials not found. Please set:");
      console.error("   export AWS_ACCESS_KEY_ID='your-key'");
      console.error("   export AWS_SECRET_ACCESS_KEY='your-secret'\n");
    }
    
    process.exit(1);
  }
}

// Run the script
listSnapshots().catch((error) => {
  console.error("\n💥 Fatal error:", error);
  process.exit(1);
});

