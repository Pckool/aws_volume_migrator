import {
  EC2Client,
  DescribeSnapshotsCommand,
  DeleteSnapshotCommand,
  type Snapshot,
} from "@aws-sdk/client-ec2";
import {
  EBSClient,
  ListSnapshotBlocksCommand,
  GetSnapshotBlockCommand,
  type Block,
} from "@aws-sdk/client-ebs";
import { existsSync, mkdirSync, statSync } from "fs";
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
    // Default to lower concurrency to avoid AWS rate limits
    // AWS EBS Direct API has limits on concurrent requests
    this.config = {
      accessKeyId: config.accessKeyId || "",
      secretAccessKey: config.secretAccessKey || "",
      concurrency: config.concurrency || 3, // Reduced from 5 to 3 for better stability
      skipExisting: config.skipExisting ?? true,
      snapshotIds: config.snapshotIds || [],
      tags: config.tags || {},
      ...config,
    };

    const clientConfig = {
      region: this.config.region,
      maxAttempts: 3, // Retry up to 3 times for transient errors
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
    const storageTier = snapshot.StorageTier || "standard";
    const outputPath = join(this.config.destinationPath, `${snapshotId}.img`);

    console.log(`\n[${ index + 1}/${total}] 📥 Processing: ${snapshotId}`);
    console.log(`    Description: ${description}`);
    console.log(`    Size: ${sizeGb} GB`);
    console.log(`    State: ${snapshot.State}`);
    console.log(`    Storage Tier: ${storageTier === "archive" ? "❄️ ARCHIVE" : "💾 Standard"}`);

    // Check if snapshot is archived
    if (storageTier === "archive") {
      console.log(`    ❌ ERROR: Snapshot is in ARCHIVE tier and must be restored first!`);
      console.log(`    💡 Restore it using: aws ebs restore-snapshot-tier --snapshot-id ${snapshotId}`);
      console.log(`    ⏱️  Restoration can take up to 72 hours.`);
      throw new Error(`Snapshot ${snapshotId} is in archive tier and must be restored before download`);
    }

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
    console.log(`    ⚡ Concurrency: ${this.config.concurrency} parallel download${this.config.concurrency === 1 ? '' : 's'}`);
    if (this.config.concurrency === 1) {
      console.log(`    ℹ️  Serial mode: downloading blocks one at a time (slowest but most stable)`);
    }

    // Download blocks
    const startTime = Date.now();
    let bytesDownloaded = 0;

    // Open file for writing
    let fileHandle;
    try {
      fileHandle = await open(outputPath, "w");
    } catch (error: any) {
      throw new Error(`Failed to create output file ${outputPath}: ${error.message}`);
    }

    try {
      console.log(`    🚀 Starting block downloads...`);
      
      // Download blocks in parallel with concurrency limit
      await this.downloadBlocksWithConcurrency(
        snapshotId,
        blocks,
        fileHandle,
        (currentBlock: number, blockBytes: number) => {
          bytesDownloaded += blockBytes;
          const elapsedSeconds = (Date.now() - startTime) / 1000;
          const speedMBps = elapsedSeconds > 0 ? bytesDownloaded / 1024 / 1024 / elapsedSeconds : 0;
          const remainingBytes = totalBytes - bytesDownloaded;
          const etaSeconds = speedMBps > 0 ? remainingBytes / (bytesDownloaded / elapsedSeconds) : 0;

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

          // Print progress every 100 blocks (or every 10 for small snapshots)
          const progressInterval = blocks.length > 1000 ? 100 : 10;
          if (currentBlock % progressInterval === 0 || currentBlock === blocks.length) {
            const progress = ((currentBlock / blocks.length) * 100).toFixed(1);
            const downloaded = (bytesDownloaded / 1024 / 1024).toFixed(2);
            const totalMB = (totalBytes / 1024 / 1024).toFixed(2);
            const speed = speedMBps.toFixed(2);
            const eta = etaSeconds > 60 ? `${(etaSeconds / 60).toFixed(1)}m` : `${etaSeconds.toFixed(0)}s`;
            
            process.stdout.write(
              `\r    📊 Progress: ${progress}% (${downloaded}/${totalMB} MB) | Speed: ${speed} MB/s | ETA: ${eta} | Block: ${currentBlock}/${blocks.length}    `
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
    } catch (error: any) {
      console.error(`\n    ❌ ERROR during download: ${error.message}`);
      // Error will be re-thrown after cleanup
      throw error;
    } finally {
      // Ensure file handle is always closed
      try {
        await fileHandle.close();
      } catch (closeError) {
        // Ignore close errors
      }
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
    const MAX_RETRIES = 5; // Increased retries
    const BASE_RETRY_DELAY_MS = 2000; // Increased base delay
    let currentIndex = 0;
    const activeDownloads = new Set<Promise<void>>();
    const failedBlocks: Array<{ block: Block; index: number; retries: number }> = [];
    let rateLimitBackoff = 0; // Track rate limit backoff

    console.log(`    📝 Starting download loop: ${blocks.length} blocks, concurrency: ${this.config.concurrency}`);

    // Download blocks with concurrency limit
    while (currentIndex < blocks.length || activeDownloads.size > 0 || failedBlocks.length > 0) {
      // Retry failed blocks first
      while (failedBlocks.length > 0 && activeDownloads.size < this.config.concurrency) {
        const failed = failedBlocks.shift()!;
        if (failed.retries >= MAX_RETRIES) {
          throw new Error(
            `Failed to download block ${failed.index} after ${MAX_RETRIES} retries`
          );
        }

        // Exponential backoff for retries
        const retryDelay = BASE_RETRY_DELAY_MS * Math.pow(2, failed.retries);
        
        const downloadPromise = this.downloadBlockWithRetry(
          snapshotId,
          failed.block,
          failed.index,
          fileHandle,
          BLOCK_SIZE,
          failed.retries + 1,
          retryDelay
        )
          .then(() => {
            onBlockDownloaded(failed.index + 1, BLOCK_SIZE);
            rateLimitBackoff = 0; // Reset backoff on success
          })
          .catch((error) => {
            // Check if it's a rate limit error
            const isRateLimit = error.message.includes("Rate limited") || 
                                error.message.includes("Throttling") ||
                                error.message.includes("ServiceQuotaExceeded");
            
            if (isRateLimit) {
              rateLimitBackoff = Math.min(rateLimitBackoff + 1, 5); // Max 5x backoff
            }
            
            // Re-add to failed blocks for retry
            failedBlocks.push({ ...failed, retries: failed.retries + 1 });
          })
          .finally(() => {
            activeDownloads.delete(downloadPromise);
          });

        activeDownloads.add(downloadPromise);
      }

      // Start new downloads up to concurrency limit (only if no failed blocks need retry)
      while (
        currentIndex < blocks.length &&
        activeDownloads.size < this.config.concurrency &&
        failedBlocks.length === 0
      ) {
        const block = blocks[currentIndex];
        const blockIndex = currentIndex;
        currentIndex++;

        const downloadPromise = this.downloadBlockWithRetry(
          snapshotId,
          block,
          blockIndex,
          fileHandle,
          BLOCK_SIZE,
          0,
          BASE_RETRY_DELAY_MS
        )
          .then(() => {
            const blockCompleteTime = Date.now();
            onBlockDownloaded(blockIndex + 1, BLOCK_SIZE);
            rateLimitBackoff = 0; // Reset backoff on success
            
            // Log block start every 100 blocks in serial mode
            if (this.config.concurrency === 1 && (blockIndex + 1) % 100 === 0) {
              console.log(`    📥 Processing block ${blockIndex + 1}/${blocks.length}...`);
            }
          })
          .catch((error) => {
            // Check if it's a rate limit error
            const isRateLimit = error.message.includes("Rate limited") || 
                                error.message.includes("Throttling") ||
                                error.message.includes("ServiceQuotaExceeded");
            
            if (isRateLimit) {
              rateLimitBackoff = Math.min(rateLimitBackoff + 1, 5); // Max 5x backoff
            }
            
            // Add to failed blocks for retry
            failedBlocks.push({ block, index: blockIndex, retries: 0 });
          })
          .finally(() => {
            activeDownloads.delete(downloadPromise);
          });

        activeDownloads.add(downloadPromise);
      }

      // Wait for downloads to complete
      // In serial mode, wait for the single promise to fully complete
      // In parallel mode, wait for at least one to complete
      if (activeDownloads.size > 0) {
        try {
          if (this.config.concurrency === 1) {
            // Serial mode: wait for the single active download to complete fully
            await Promise.all(Array.from(activeDownloads));
          } else {
            // Parallel mode: wait for at least one to complete
            await Promise.race(activeDownloads);
          }
        } catch (error) {
          // Error already handled in individual promises
        }
      }
      
      // If we hit rate limits, add a delay before retrying failed blocks
      if (rateLimitBackoff > 0 && activeDownloads.size === 0 && failedBlocks.length > 0) {
        const backoffDelay = BASE_RETRY_DELAY_MS * Math.pow(2, rateLimitBackoff);
        console.log(`    ⏸️  Rate limit backoff: waiting ${(backoffDelay/1000).toFixed(1)}s before retrying...`);
        await new Promise(resolve => setTimeout(resolve, backoffDelay));
        rateLimitBackoff = 0; // Reset after backoff
      }
    }
    
    console.log(`    ✅ Download loop completed`);
    
    if (failedBlocks.length > 0) {
      throw new Error(`Failed to download ${failedBlocks.length} blocks after ${MAX_RETRIES} retries each`);
    }
  }

  /**
   * Downloads a single block with retry logic
   */
  private async downloadBlockWithRetry(
    snapshotId: string,
    block: Block,
    blockIndex: number,
    fileHandle: any,
    blockSize: number,
    retryCount: number,
    retryDelayMs: number
  ): Promise<void> {
    // Add exponential backoff delay for retries
    if (retryCount > 0) {
      const delay = retryDelayMs * Math.pow(2, retryCount - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    return this.downloadBlock(snapshotId, block, blockIndex, fileHandle, blockSize);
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
    const blockStartTime = Date.now();
    const REQUEST_TIMEOUT_MS = 60000; // 60 seconds - aggressive timeout for HTTP request
    const STREAM_TIMEOUT_MS = 90000; // 90 seconds - timeout for stream reading
    
    // Create AbortController for request timeout
    const abortController = new AbortController();
    const requestTimeout = setTimeout(() => {
      abortController.abort();
    }, REQUEST_TIMEOUT_MS);
    
    const command = new GetSnapshotBlockCommand({
      SnapshotId: snapshotId,
      BlockIndex: block.BlockIndex!,
      BlockToken: block.BlockToken!,
    });

    let response;
    try {
      // Send request with abort signal and explicit timeout
      response = await Promise.race([
        this.ebsClient.send(command, { abortSignal: abortController.signal }),
        new Promise<never>((_, reject) => {
          setTimeout(() => {
            clearTimeout(requestTimeout);
            reject(new Error(`Request timeout for block ${blockIndex} (exceeded ${REQUEST_TIMEOUT_MS}ms)`));
          }, REQUEST_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(requestTimeout);
    } catch (error: any) {
      clearTimeout(requestTimeout);
      
      // Check if it's an abort/timeout error
      if (error.name === "AbortError" || error.message.includes("timeout") || error.message.includes("aborted")) {
        throw new Error(`Request timeout for block ${blockIndex} - AWS request took too long`);
      }
      
      // Handle specific AWS errors
      if (error.name === "Throttling" || error.name === "ServiceQuotaExceededException") {
        throw new Error(`Rate limited: ${error.message}`);
      }
      if (error.name === "InvalidSnapshot.NotFound" || error.name === "InvalidSnapshot.InUse") {
        throw new Error(`Snapshot not available: ${error.message}`);
      }
      throw error;
    }

    if (!response.BlockData) {
      throw new Error(`No data returned for block ${blockIndex}`);
    }

    // Convert the stream to a buffer with aggressive timeout mechanism
    // The timeout must fire even if no chunks arrive OR if stream stalls mid-block
    const chunks: Uint8Array[] = [];
    const INITIAL_TIMEOUT_MS = 20000; // 20 seconds to receive first chunk (aggressive)
    const STALL_TIMEOUT_MS = 15000; // 15 seconds max between chunks (aggressive)
    const streamStartTime = Date.now();
    let lastChunkTime = streamStartTime;
    let chunkCount = 0;
    let streamStalled = false;

    // Create an aggressive stall detection promise that monitors for stalls
    let stallChecker: NodeJS.Timeout | null = null;
    const stallDetectionPromise = new Promise<never>((_, reject) => {
      stallChecker = setInterval(() => {
        const now = Date.now();
        const totalElapsed = now - streamStartTime;
        const timeSinceLastChunk = now - lastChunkTime;

        // Check for mid-stream stall (no chunks received for too long) - most common issue
        if (chunkCount > 0 && timeSinceLastChunk > STALL_TIMEOUT_MS) {
          if (stallChecker) clearInterval(stallChecker);
          streamStalled = true;
          reject(new Error(`Stream stalled for block ${blockIndex} (no data for ${timeSinceLastChunk}ms after ${chunkCount} chunks)`));
          return;
        }

        // Check for initial timeout (no chunks received at all)
        if (chunkCount === 0 && totalElapsed > INITIAL_TIMEOUT_MS) {
          if (stallChecker) clearInterval(stallChecker);
          streamStalled = true;
          reject(new Error(`Timeout downloading block ${blockIndex} (no data received after ${INITIAL_TIMEOUT_MS}ms)`));
          return;
        }

        // Check for total timeout (safety net)
        if (totalElapsed > STREAM_TIMEOUT_MS) {
          if (stallChecker) clearInterval(stallChecker);
          streamStalled = true;
          reject(new Error(`Timeout downloading block ${blockIndex} (exceeded ${STREAM_TIMEOUT_MS}ms total)`));
          return;
        }
      }, 2000); // Check every 2 seconds (more frequent checks)
    });

    // Create the stream reading promise with explicit error handling
    const readStreamPromise = async (): Promise<void> => {
      const stream = response.BlockData as any;
      
      try {
        // Handle stream errors explicitly and add destroy capability
        if (stream.on && typeof stream.on === 'function') {
          // Stream-like object - attach error handler
          stream.on('error', (err: Error) => {
            if (stallChecker) clearInterval(stallChecker);
            streamStalled = true;
            // Try to destroy the stream if possible
            if (typeof stream.destroy === 'function') {
              stream.destroy();
            }
            throw new Error(`Stream error for block ${blockIndex}: ${err.message}`);
          });
        }
        
        for await (const chunk of stream) {
          if (streamStalled) {
            // Try to destroy the stream if we detected a stall
            if (typeof stream.destroy === 'function') {
              stream.destroy();
            }
            break; // Stop reading if we've detected a stall
          }

          const now = Date.now();
          chunkCount++;
          lastChunkTime = now;
          
          chunks.push(chunk);
        }
        
        // Clean up stall checker on successful completion
        if (stallChecker) clearInterval(stallChecker);
        
        // Log stream completion
        if (chunkCount === 0) {
          console.warn(`    ⚠️  Block ${blockIndex} stream completed but received 0 chunks`);
        }
      } catch (error: any) {
        if (stallChecker) clearInterval(stallChecker);
        streamStalled = true;
        
        // Try to destroy the stream on error
        if (typeof stream.destroy === 'function') {
          stream.destroy();
        }
        
        // Re-throw stream errors with context
        if (error.message.includes("Timeout") || error.message.includes("stalled")) {
          throw error;
        }
        throw new Error(`Stream error for block ${blockIndex}: ${error.message} (received ${chunkCount} chunks)`);
      }
    };

    // Race the stream reading against the stall detection
    // This ensures timeout fires even if no chunks arrive OR if stream stalls mid-block
    try {
      await Promise.race([readStreamPromise(), stallDetectionPromise]);
    } catch (error: any) {
      if (stallChecker) clearInterval(stallChecker);
      streamStalled = true;
      
      // Try to destroy the stream if it exists
      if (response.BlockData && typeof (response.BlockData as any).destroy === 'function') {
        (response.BlockData as any).destroy();
      }
      
      if (error.message.includes("Timeout") || error.message.includes("stalled")) {
        throw error;
      }
      throw new Error(`Stream error for block ${blockIndex}: ${error.message}`);
    }

    const buffer = Buffer.concat(chunks);

    // Verify block size matches expected size
    if (buffer.length !== blockSize && buffer.length > 0) {
      // Some blocks may be smaller (last block), but should not be larger
      if (buffer.length > blockSize) {
        throw new Error(`Block ${blockIndex} size mismatch: expected ${blockSize}, got ${buffer.length}`);
      }
    }

    // Write block at the correct offset (blocks must be written in order)
    const offset = block.BlockIndex! * blockSize;
    try {
      await fileHandle.write(buffer, 0, buffer.length, offset);
    } catch (error: any) {
      throw new Error(`Failed to write block ${blockIndex} to disk: ${error.message}`);
    }

  }

  /**
   * Verifies that a downloaded snapshot file exists and matches expected size
   */
  private verifySnapshotFile(snapshotId: string, expectedSizeGB: number): boolean {
    const outputPath = join(this.config.destinationPath, `${snapshotId}.img`);
    
    if (!existsSync(outputPath)) {
      return false;
    }
    
    try {
      const stats = statSync(outputPath);
      const fileSizeGB = stats.size / (1024 * 1024 * 1024);
      // Allow 1% tolerance for size differences (last block may be smaller)
      const tolerance = expectedSizeGB * 0.01;
      return fileSizeGB >= (expectedSizeGB - tolerance);
    } catch {
      return false;
    }
  }

  /**
   * Deletes snapshots from AWS after successful download
   * Only deletes snapshots that have been successfully downloaded and verified
   */
  async deleteSnapshots(
    snapshotIds: string[],
    snapshotMap: Map<string, { sizeGB: number; description?: string }>
  ): Promise<{ deleted: string[]; failed: Array<{ snapshotId: string; error: string }> }> {
    const result = {
      deleted: [] as string[],
      failed: [] as Array<{ snapshotId: string; error: string }>,
    };

    for (const snapshotId of snapshotIds) {
      const snapshotInfo = snapshotMap.get(snapshotId);
      if (!snapshotInfo) {
        result.failed.push({
          snapshotId,
          error: "Snapshot info not found",
        });
        continue;
      }

      // Verify file exists and size matches before deletion
      if (!this.verifySnapshotFile(snapshotId, snapshotInfo.sizeGB)) {
        result.failed.push({
          snapshotId,
          error: "File verification failed - file missing or size mismatch",
        });
        continue;
      }

      try {
        const command = new DeleteSnapshotCommand({
          SnapshotId: snapshotId,
        });

        await this.ec2Client.send(command);
        result.deleted.push(snapshotId);
        console.log(`    ✅ Deleted snapshot ${snapshotId}`);
      } catch (error: any) {
        // Handle specific AWS errors
        let errorMessage = error.message;
        
        if (error.name === "InvalidSnapshot.InUse") {
          errorMessage = "Snapshot is in use (may be attached to an AMI)";
        } else if (error.name === "InvalidSnapshot.NotFound") {
          errorMessage = "Snapshot not found (may have been deleted already)";
        }
        
        result.failed.push({
          snapshotId,
          error: errorMessage,
        });
        console.error(`    ❌ Failed to delete snapshot ${snapshotId}: ${errorMessage}`);
      }
    }

    return result;
  }

  /**
   * Clean up resources
   */
  async close(): Promise<void> {
    // AWS SDK clients don't need explicit cleanup in most cases
    // But this method is here for future use if needed
  }
}

