# Interactive Migration Demo

This document shows you what to expect when using the interactive migration tool.

## Starting the Tool

```bash
$ bun start
```

## Step-by-Step Walkthrough

### 1. Welcome Screen

```
┌  🚀 EBS Snapshot Migration Tool
│
```

### 2. Select AWS Region

```
◆  Select AWS region
│  ● US East (N. Virginia)
│  ○ US East (Ohio)  
│  ○ US West (N. California)
│  ○ US West (Oregon)
│  ○ Europe (Ireland)
│  ○ Europe (London)
│  ○ Europe (Frankfurt)
│  ○ Asia Pacific (Singapore)
│  ○ Asia Pacific (Sydney)
│  ○ Asia Pacific (Tokyo)
└  Use arrow keys. Return to submit.
```

### 3. Fetching Snapshots

```
◇  Select AWS region
│  US East (N. Virginia)
│
◓  Fetching snapshots from AWS...
```

### 4. Snapshots Found

```
◇  Found 5 snapshots
│
```

### 5. Select Snapshots

```
◆  Select snapshots to download (use space to select, enter to confirm)
│  ◻ web-server - 10GB (2024-10-15) 
│     snap-1234567890abcdef0
│  ◻ database - 25GB (2024-10-14)
│     snap-0987654321fedcba0  
│  ◻ redis-cache - 5GB (2024-10-14)
│     snap-abcdef0123456789
│  ◻ app-server - 15GB (2024-10-13)
│     snap-111222333444555
│  ◻ worker-node - 20GB (2024-10-12)
│     snap-666777888999aaa
└  Space to select. Return to submit.
```

After selecting (using spacebar):

```
◆  Select snapshots to download (use space to select, enter to confirm)
│  ◼ web-server - 10GB (2024-10-15) 
│  ◼ database - 25GB (2024-10-14)
│  ◻ redis-cache - 5GB (2024-10-14)
│  ◻ app-server - 15GB (2024-10-13)
│  ◻ worker-node - 20GB (2024-10-12)
└  2 selected. Return to submit.
```

### 6. Selection Summary

```
◇  Selection
│  2 snapshots selected
│  Total size: 35.00 GB
│
```

### 7. Select Destination Drive

```
◆  Select destination drive
│  ○ External SSD - 480.00 GB free
│     /Volumes/External SSD
│  ● Backup Drive - 1.50 TB free
│     /Volumes/Backup
│  ○ USB Drive - 256.00 GB free
│     /Volumes/USB
│  ○ Current directory - 50.00 GB free
│     /Users/you/Developer/volume_migration
│  ○ Enter custom path
└  Use arrow keys. Return to submit.
```

### 8. Enter Folder Name

```
◇  Select destination drive
│  Backup Drive - 1.50 TB free
│
◆  Enter folder name for snapshots
│  ebs-snapshots_
└  
```

### 9. Select Concurrency

```
◇  Enter folder name for snapshots
│  ebs-snapshots
│
◆  Select download concurrency (higher = faster but more network usage)
│  ○ Low (3) - Slower but safer
│  ● Medium (5) - Balanced (recommended)
│  ○ High (8) - Faster
│  ○ Very High (10) - Maximum speed
└  Use arrow keys. Return to submit.
```

### 10. Confirmation

```
◇  Select download concurrency
│  Medium (5) - Balanced (recommended)
│
◆  Ready to start migration?
│  ● Yes / ○ No
└
```

### 11. Migration Configuration Summary

```
◇  Ready to start migration?
│  Yes
│
◇  Migration Configuration
│  Region: us-east-1
│  Snapshots: 2
│  Destination: /Volumes/Backup/ebs-snapshots
│  Concurrency: 5
│  Total size: 35.00 GB
│
```

### 12. Migration Progress

```
╔════════════════════════════════════════════════════════╗
║        AWS EBS SNAPSHOT MIGRATION SCRIPT               ║
╚════════════════════════════════════════════════════════╝

Region: us-east-1
Destination: /Volumes/Backup/ebs-snapshots
Block concurrency: 5
Skip existing: true

📋 Listing EBS snapshots...
✅ Found 2 snapshots
📦 Total estimated size: 35.00 GB

🚀 Starting migration of 2 snapshots...
   Destination: /Volumes/Backup/ebs-snapshots

📸 Snapshot: snap-1234567890abcdef0
   Description: ECS Task volume - web-server
   Size: 10 GB
   State: completed
   Created: 2024-10-15T14:30:00.000Z
⬇️  Downloading blocks...
   Found 1280 blocks to download
   Progress: 78.4% (1003/1280 blocks)
```

### 13. Completion

```
   Progress: 100.0% (1280/1280 blocks)
   ✅ Downloaded 1280 blocks (10.24 GB)
✅ Downloaded snap-1234567890abcdef0

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📊 Progress: 50.0%
   Downloaded: 1/2
   Skipped: 0
   Failed: 0
   Data transferred: 10.24 GB
   Average speed: 42.15 MB/s
   Elapsed: 4m 3s
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📸 Snapshot: snap-0987654321fedcba0
   Description: ECS Task volume - database
   Size: 25 GB
   State: completed
   Created: 2024-10-14T10:20:00.000Z
⬇️  Downloading blocks...
   Found 3200 blocks to download
   Progress: 100.0% (3200/3200 blocks)
   ✅ Downloaded 3200 blocks (25.60 GB)
✅ Downloaded snap-0987654321fedcba0

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📊 Progress: 100.0%
   Downloaded: 2/2
   Skipped: 0
   Failed: 0
   Data transferred: 35.84 GB
   Average speed: 38.92 MB/s
   Elapsed: 15m 21s
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

╔════════════════════════════════════════════════════════╗
║         EBS SNAPSHOT MIGRATION COMPLETE                ║
╚════════════════════════════════════════════════════════╝
✅ Successfully downloaded: 2
⏭️  Skipped (already exist): 0
❌ Failed: 0
📦 Total data transferred: 35.84 GB
⏱️  Total time: 15m 21s
⚡ Average speed: 38.92 MB/s
════════════════════════════════════════════════════════

│
└  ✨ Migration completed successfully!
```

## Features Demonstrated

### User-Friendly Selection
- **Visual feedback**: Selected items are clearly marked with ◼
- **Easy navigation**: Use arrow keys and spacebar
- **Context hints**: Each option shows relevant information
- **Clear labels**: Snapshots show name, size, and date

### Smart Drive Detection
- **Auto-discovery**: Finds external drives on macOS and Linux
- **Free space**: Shows available space for each drive
- **Custom paths**: Option to enter any path manually

### Safety Features
- **Confirmation step**: Review everything before starting
- **Skip existing**: Won't re-download files that exist
- **Progress tracking**: See exactly what's happening
- **Error handling**: Failed downloads are reported clearly

### Performance Control
- **Concurrency options**: Choose speed vs. safety
- **Real-time stats**: See download speed and ETA
- **Efficient downloads**: Parallel block downloads within each snapshot

## Navigation Tips

- **Arrow keys** (↑↓): Navigate options
- **Spacebar**: Select/deselect in multi-select
- **Enter/Return**: Confirm selection
- **Ctrl+C**: Cancel at any time
- **Type to filter**: In some prompts, you can type to search

## Next Steps

After migration completes, your snapshots will be in:
```
/Volumes/Backup/ebs-snapshots/
├── snap-1234567890abcdef0.img
└── snap-0987654321fedcba0.img
```

You can:
- Mount them to explore the data
- Archive them for long-term storage
- Restore them back to AWS if needed
- Keep them as offline backups


