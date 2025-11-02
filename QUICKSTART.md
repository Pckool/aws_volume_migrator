# Quick Start Guide

Get your ECS container volumes migrated with an easy interactive CLI!

## 🚀 The Easiest Way (Interactive Mode)

### Step 1: Set Up AWS Credentials

```bash
export AWS_ACCESS_KEY_ID="your-access-key"
export AWS_SECRET_ACCESS_KEY="your-secret-key"
```

Or use AWS CLI:
```bash
aws configure
```

### Step 2: Run the Interactive Tool

```bash
bun start
```

That's it! The interactive CLI will guide you through:

1. **Select AWS Region** - Pick where your snapshots are stored
2. **Choose Snapshots** - See all your snapshots and select which ones to download
3. **Pick Drive** - Select from detected external drives or enter a custom path
4. **Name Folder** - Choose where to save the snapshots
5. **Set Speed** - Choose download concurrency (faster = more network usage)
6. **Confirm & Go** - Review and start the migration!

### What It Looks Like

```
┌  🚀 EBS Snapshot Migration Tool
│
◇  Select AWS region
│  ● US East (N. Virginia)
│  ○ US East (Ohio)
│  ○ US West (Oregon)
│  ...
│
◇  Found 5 snapshots
│
◆  Select snapshots to download (use space to select, enter to confirm)
│  ◻ web-server-volume - 10GB (2024-10-15)
│  ◼ database-volume - 25GB (2024-10-14)
│  ◻ cache-volume - 5GB (2024-10-14)
│  ...
│
◇  Selection: 2 snapshots selected, Total size: 30.00 GB
│
◆  Select destination drive
│  ○ External SSD - 500.00 GB free (/Volumes/External)
│  ● My Backup Drive - 1.50 TB free (/Volumes/Backup)
│  ○ Enter custom path
│
◇  Enter folder name for snapshots
│  ebs-snapshots
│
◆  Select download concurrency
│  ○ Low (3) - Slower but safer
│  ● Medium (5) - Balanced (recommended)
│  ○ High (8) - Faster
│  ○ Very High (10) - Maximum speed
│
◆  Ready to start migration?
│  Yes
│
◇  Migration Configuration
│  Region: us-east-1
│  Snapshots: 2
│  Destination: /Volumes/Backup/ebs-snapshots
│  Concurrency: 5
│  Total size: 30.00 GB
│
└  ✨ Migration started!
```

---

## ⚡ Command-Line Mode (For Automation)

If you prefer environment variables or want to automate:

### Step 1: Set Everything Up

```bash
export AWS_ACCESS_KEY_ID="your-key"
export AWS_SECRET_ACCESS_KEY="your-secret"
export AWS_REGION="us-east-1"
export DESTINATION_PATH="/Volumes/MyExternalDrive/backups"
```

### Step 2: List Your Snapshots

```bash
bun run list
```

### Step 3: Migrate

```bash
# Download ALL snapshots
bun run migrate

# Download SPECIFIC snapshots
SNAPSHOT_IDS=snap-abc123,snap-def456 bun run migrate

# Download by TAG
TAG_Environment=production bun run migrate
```

---

## 📦 What You'll Get

After migration, you'll have raw disk images on your external drive:

```
/Volumes/MyExternalDrive/ebs-snapshots/
├── snap-1234567890abcdef0.img (10 GB)
├── snap-0987654321fedcba0.img (25 GB)
└── snap-abcdef0123456789.img (50 GB)
```

These are complete disk images that you can:
- Mount and explore
- Restore to AWS
- Archive for long-term storage
- Analyze with forensics tools

---

## 🔧 Mounting the Images (Optional)

To explore the data inside a snapshot:

### Linux
```bash
sudo mkdir /mnt/snapshot
sudo mount -o loop,ro snap-abc123.img /mnt/snapshot
ls /mnt/snapshot
sudo umount /mnt/snapshot
```

### macOS
```bash
hdiutil attach -readonly snap-abc123.img
# Find mount point with: df -h
# Eject when done from Finder or: hdiutil detach /Volumes/MountPoint
```

---

## 💡 Tips

- **First time?** Use interactive mode (`bun start`)
- **Automating?** Use command-line mode (`bun run migrate`)
- **Check space first:** Run `df -h /Volumes/YourDrive`
- **Large migrations?** Download in batches using specific snapshot IDs or tags
- **Faster downloads?** Increase concurrency in interactive mode or set `CONCURRENCY=10`

---

## ❓ Troubleshooting

**"AWS credentials not found"**  
→ Set `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`

**"No snapshots found"**  
→ Check you're in the correct AWS region

**"Access Denied"**  
→ Verify your IAM user has: `ec2:DescribeSnapshots`, `ebs:ListSnapshotBlocks`, `ebs:GetSnapshotBlock`

**Out of space**  
→ Use interactive mode to select only specific snapshots

---

## 📚 Need More Help?

See the full [README.md](./README.md) for:
- Detailed documentation
- All configuration options
- Performance tuning
- Cost estimates
- Advanced usage
