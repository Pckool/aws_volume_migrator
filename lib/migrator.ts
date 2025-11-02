import {
  EC2Client,
  DescribeSnapshotsCommand,
  type Snapshot,
} from "@aws-sdk/client-ec2";
import {
  EBSClient,
  ListSnapshotBlocksCommand,
  GetSnapshotBlockCommand,
  type Block,
} from "@aws-sdk/client-ebs";
import { existsSync, mkdirSync } from "fs";
import { open } from "fs/promises";
import { join } from "path";

/**
 * Configuration for the EBS Snapshot Migrator
 */
export interface MigratorConfig {
  /** AWS region */
  region: string;
  /** Destination directory path */
  destinationPath: string;
  /** AWS access key ID (optional if using environment variables) */
  accessKeyId?: string;
  /** AWS secret access key (optional if using environment variables) */
  secretAccessKey?: string;
  /** Number of parallel block downloads (default: 5) */
  concurrency?: number;
  /** Skip already downloaded snapshots (default: true) */
  skipExisting?: boolean;
  /** Specific snapshot IDs to download (optional) */
  snapshotIds?: string[];
  /** Tag filters (optional) */
  tags?: Record<string, string>;
}

/**
 * Progress callback information
 */
export interface ProgressInfo {
  snapshotId: string;
  snapshotIndex: number;
  totalSnapshots: number;
  currentBlock: number;
  totalBlocks: number;
  bytesDownloaded: number;
  totalBytes: number;
  speedMBps: number;
  etaSeconds: number;
  status: "downloading" | "completed" | "failed" | "skipped";
}

/**
 * Migration result
 */
export interface MigrationResult {
  success: boolean;
  snapshotsDownloaded: number;
  snapshotsSkipped: number;
  snapshotsFailed: number;
  totalBytes: number;
  durationSeconds: number;
  failedSnapshots: Array<{ snapshotId: string; error: string }>;
}

/**
 * Main EBS Snapshot Migrator Class
 * 
 * Downloads EBS snapshots directly to local storage using EBS Direct APIs.
 * No EC2 instance required!
 */
export class EBSSnapshotMigrator {
  private ec2Client: EC2Client;
  private ebsClient: EBSClient;
  private config: Required<MigratorConfig>;

  constructor(config: MigratorConfig) {
    this.config = {
      accessKeyId: config.accessKeyId || "",
      secretAccessKey: config.secretAccessKey || "",
      concurrency: config.concurrency || 5,
      skipExisting: config.skipExisting ?? true,
      snapshotIds: config.snapshotIds || [],
      tags: config.tags || {},
      ...config,
    };

    const clientConfig = {
      region: this.config.region,
      ...(this.config.accessKeyId &&
        this.config.secretAccessKey && {
          credentials: {
            accessKeyId: this.config.accessKeyId,
            secretAccessKey: this.config.secretAccessKey,
          },
        }),
    };

    this.ec2Client = new EC2Client(clientConfig);
    this.ebsClient = new EBSClient(clientConfig);

    // Ensure destination directory exists
    if (!existsSync(this.config.destinationPath)) {
      mkdirSync(this.config.destinationPath, { recursive: true });
    }
  }

  /**
   * Lists all available snapshots with optional filtering
   */
  async listSnapshots(): Promise<Snapshot[]> {
    const filters: any[] = [];

    // Filter by specific snapshot IDs
    if (this.config.snapshotIds.length > 0) {
      // Don't use filters for specific IDs, use SnapshotIds parameter instead
    }

    // Filter by tags
    Object.entries(this.config.tags).forEach(([key, value]) => {
      filters.push({
        Name: `tag:${key}`,
        Values: [value],
      });
    });

    const command = new DescribeSnapshotsCommand({
      OwnerIds: ["self"],
      ...(this.config.snapshotIds.length > 0 && {
        SnapshotIds: this.config.snapshotIds,
      }),
      ...(filters.length > 0 && { Filters: filters }),
    });

    try {
      const response = await this.ec2Client.send(command);
      return response.Snapshots || [];
    } catch (error: any) {
      throw new Error(`Failed to list snapshots: ${error.message}`);
    }
  }

  /**
   * Downloads all snapshots to the destination path
   */
  async migrate(
    onProgress?: (progress: ProgressInfo) => void
  ): Promise<MigrationResult> {
    const startTime = Date.now();
    const results: MigrationResult = {
      success: false,
      snapshotsDownloaded: 0,
      snapshotsSkipped: 0,
      snapshotsFailed: 0,
      totalBytes: 0,
      durationSeconds: 0,
      failedSnapshots: [],
    };

    try {
      const snapshots = await this.listSnapshots();

      if (snapshots.length === 0) {
        console.log("⚠️  No snapshots found to migrate");
        results.success = true;
        return results;
      }

      console.log(`\n📦 Found ${snapshots.length} snapshot(s) to process\n`);

      for (let i = 0; i < snapshots.length; i++) {
        const snapshot = snapshots[i];
        const snapshotId = snapshot.SnapshotId!;

        try {
          const result = await this.downloadSnapshot(
            snapshot,
            i,
            snapshots.length,
            onProgress
          );

          if (result.skipped) {
            results.snapshotsSkipped++;
          } else {
            results.snapshotsDownloaded++;
            results.totalBytes += result.bytesDownloaded;
          }
        } catch (error: any) {
          console.error(`\n❌ Failed to download ${snapshotId}: ${error.message}`);
          results.snapshotsFailed++;
          results.failedSnapshots.push({
            snapshotId,
            error: error.message,
          });
        }
      }

      results.success = results.snapshotsFailed === 0;
      results.durationSeconds = (Date.now() - startTime) / 1000;

      return results;
    } catch (error: any) {
      throw new Error(`Migration failed: ${error.message}`);
    }
  }

  /**
   * Downloads a single snapshot
   */
  private async downloadSnapshot(
    snapshot: Snapshot,
    index: number,
    total: number,
    onProgress?: (progress: ProgressInfo) => void
  ): Promise<{ skipped: boolean; bytesDownloaded: number }> {
    const snapshotId = snapshot.SnapshotId!;
    const description = snapshot.Description || "No description";
    const sizeGb = snapshot.VolumeSize || 0;
    const outputPath = join(this.config.destinationPath, `${snapshotId}.img`);

    console.log(`\n[${ index + 1}/${total}] 📥 Processing: ${snapshotId}`);
    console.log(`    Description: ${description}`);
    console.log(`    Size: ${sizeGb} GB`);
    console.log(`    State: ${snapshot.State}`);

    // Check if already downloaded
    if (this.config.skipExisting && existsSync(outputPath)) {
      console.log(`    ⏭️  Skipped (already exists): ${outputPath}`);
      
      if (onProgress) {
        onProgress({
          snapshotId,
          snapshotIndex: index,
          totalSnapshots: total,
          currentBlock: 0,
          totalBlocks: 0,
          bytesDownloaded: 0,
          totalBytes: 0,
          speedMBps: 0,
          etaSeconds: 0,
          status: "skipped",
        });
      }

      return { skipped: true, bytesDownloaded: 0 };
    }

    // List all blocks in the snapshot
    console.log(`    🔍 Listing snapshot blocks...`);
    const blocks = await this.listAllBlocks(snapshotId);
    console.log(`    📦 Found ${blocks.length} blocks`);

    if (blocks.length === 0) {
      console.log(`    ⚠️  Snapshot has no blocks, skipping`);
      return { skipped: true, bytesDownloaded: 0 };
    }

    // Calculate total size (each block is 512 KiB)
    const BLOCK_SIZE = 512 * 1024;
    const totalBytes = blocks.length * BLOCK_SIZE;

    console.log(`    💾 Downloading to: ${outputPath}`);
    console.log(`    ⚡ Concurrency: ${this.config.concurrency} parallel downloads`);

    // Download blocks
    const startTime = Date.now();
    let bytesDownloaded = 0;

    // Open file for writing
    const fileHandle = await open(outputPath, "w");

    try {
      // Download blocks in parallel with concurrency limit
      await this.downloadBlocksWithConcurrency(
        snapshotId,
        blocks,
        fileHandle,
        (currentBlock: number, blockBytes: number) => {
          bytesDownloaded += blockBytes;
          const elapsedSeconds = (Date.now() - startTime) / 1000;
          const speedMBps = bytesDownloaded / 1024 / 1024 / elapsedSeconds;
          const remainingBytes = totalBytes - bytesDownloaded;
          const etaSeconds = remainingBytes / (bytesDownloaded / elapsedSeconds);

          if (onProgress) {
            onProgress({
              snapshotId,
              snapshotIndex: index,
              totalSnapshots: total,
              currentBlock,
              totalBlocks: blocks.length,
              bytesDownloaded,
              totalBytes,
              speedMBps,
              etaSeconds,
              status: "downloading",
            });
          }

          // Print progress every 100 blocks
          if (currentBlock % 100 === 0 || currentBlock === blocks.length) {
            const progress = ((currentBlock / blocks.length) * 100).toFixed(1);
            const downloaded = (bytesDownloaded / 1024 / 1024).toFixed(2);
            const totalMB = (totalBytes / 1024 / 1024).toFixed(2);
            const speed = speedMBps.toFixed(2);
            const eta = etaSeconds > 60 ? `${(etaSeconds / 60).toFixed(1)}m` : `${etaSeconds.toFixed(0)}s`;
            
            process.stdout.write(
              `\r    📊 Progress: ${progress}% (${downloaded}/${totalMB} MB) | Speed: ${speed} MB/s | ETA: ${eta}    `
            );
          }
        }
      );

      console.log(`\n    ✅ Download completed!`);

      if (onProgress) {
        onProgress({
          snapshotId,
          snapshotIndex: index,
          totalSnapshots: total,
          currentBlock: blocks.length,
          totalBlocks: blocks.length,
          bytesDownloaded,
          totalBytes,
          speedMBps: bytesDownloaded / 1024 / 1024 / ((Date.now() - startTime) / 1000),
          etaSeconds: 0,
          status: "completed",
        });
      }

      return { skipped: false, bytesDownloaded };
    } finally {
      await fileHandle.close();
    }
  }

  /**
   * Lists all blocks in a snapshot
   */
  private async listAllBlocks(snapshotId: string): Promise<Block[]> {
    const blocks: Block[] = [];
    let nextToken: string | undefined;

    do {
      const command = new ListSnapshotBlocksCommand({
        SnapshotId: snapshotId,
        MaxResults: 10000, // Maximum allowed
        NextToken: nextToken,
      });

      const response = await this.ebsClient.send(command);

      if (response.Blocks) {
        blocks.push(...response.Blocks);
      }

      nextToken = response.NextToken;
    } while (nextToken);

    return blocks;
  }

  /**
   * Downloads blocks with concurrency control
   */
  private async downloadBlocksWithConcurrency(
    snapshotId: string,
    blocks: Block[],
    fileHandle: any,
    onBlockDownloaded: (blockIndex: number, bytes: number) => void
  ): Promise<void> {
    const BLOCK_SIZE = 512 * 1024;
    let currentIndex = 0;
    const activeDownloads = new Set<Promise<void>>();

    // Download blocks with concurrency limit
    while (currentIndex < blocks.length || activeDownloads.size > 0) {
      // Start new downloads up to concurrency limit
      while (
        currentIndex < blocks.length &&
        activeDownloads.size < this.config.concurrency
      ) {
        const block = blocks[currentIndex];
        const blockIndex = currentIndex;
        currentIndex++;

        const downloadPromise = this.downloadBlock(
          snapshotId,
          block,
          blockIndex,
          fileHandle,
          BLOCK_SIZE
        )
          .then(() => {
            onBlockDownloaded(blockIndex + 1, BLOCK_SIZE);
          })
          .catch((error) => {
            throw new Error(
              `Failed to download block ${blockIndex}: ${error.message}`
            );
          })
          .finally(() => {
            activeDownloads.delete(downloadPromise);
          });

        activeDownloads.add(downloadPromise);
      }

      // Wait for at least one download to complete
      if (activeDownloads.size > 0) {
        await Promise.race(activeDownloads);
      }
    }
  }

  /**
   * Downloads a single block and writes it to the file
   */
  private async downloadBlock(
    snapshotId: string,
    block: Block,
    blockIndex: number,
    fileHandle: any,
    blockSize: number
  ): Promise<void> {
    const command = new GetSnapshotBlockCommand({
      SnapshotId: snapshotId,
      BlockIndex: block.BlockIndex!,
      BlockToken: block.BlockToken!,
    });

    const response = await this.ebsClient.send(command);

    if (!response.BlockData) {
      throw new Error(`No data returned for block ${blockIndex}`);
    }

    // Convert the stream to a buffer
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.BlockData as any) {
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);

    // Write block at the correct offset (blocks must be written in order)
    const offset = block.BlockIndex! * blockSize;
    await fileHandle.write(buffer, 0, buffer.length, offset);
  }

  /**
   * Clean up resources
   */
  async close(): Promise<void> {
    // AWS SDK clients don't need explicit cleanup in most cases
    // But this method is here for future use if needed
  }
}

