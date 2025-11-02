# Available Commands

Quick reference for all available commands in this project.

## Main Commands

### 🌟 Interactive Migration (Recommended)
```bash
bun start
```
Launches the interactive CLI tool that guides you through the entire migration process.

**Use when:**
- First time using the tool
- Want to visually select snapshots
- Need help choosing settings
- Prefer a guided experience

---

### 📋 List Snapshots
```bash
bun run list
```
Shows all your EBS snapshots with detailed information.

**Output includes:**
- Snapshot ID
- Description
- Size (in GB)
- State (completed, pending, etc.)
- Creation date
- Tags
- Total storage and estimated cost

---

### ✅ Check Setup
```bash
bun run check
```
Validates your configuration before migrating.

**Checks:**
- AWS credentials are set
- Can connect to AWS
- EBS Direct API permissions
- Destination path exists
- Available disk space
- Bun version

---

### ⚡ Migrate (Command-Line)
```bash
bun run migrate
```
Runs the migration using environment variables.

**Requires:**
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `AWS_REGION`
- `DESTINATION_PATH`

**Optional:**
- `SNAPSHOT_IDS` - Comma-separated list
- `TAG_*` - Filter by tags
- `CONCURRENCY` - Parallel downloads (default: 5)
- `SKIP_EXISTING` - Skip existing files (default: true)

---

## Usage Examples

### Interactive Mode

```bash
# Simple - just set credentials and run
export AWS_ACCESS_KEY_ID="xxx"
export AWS_SECRET_ACCESS_KEY="yyy"
bun start
```

### Command-Line Mode

```bash
# Download ALL snapshots
DESTINATION_PATH=/Volumes/MyDrive \
AWS_REGION=us-east-1 \
bun run migrate
```

```bash
# Download SPECIFIC snapshots
DESTINATION_PATH=/Volumes/MyDrive \
SNAPSHOT_IDS=snap-abc123,snap-def456 \
bun run migrate
```

```bash
# Download by TAG
DESTINATION_PATH=/Volumes/MyDrive \
TAG_Environment=production \
TAG_Service=web \
bun run migrate
```

```bash
# Faster download with higher concurrency
DESTINATION_PATH=/Volumes/MyDrive \
CONCURRENCY=10 \
bun run migrate
```

```bash
# Re-download everything (skip nothing)
DESTINATION_PATH=/Volumes/MyDrive \
SKIP_EXISTING=false \
bun run migrate
```

---

## Environment Variables Reference

### Required
- `AWS_ACCESS_KEY_ID` - Your AWS access key
- `AWS_SECRET_ACCESS_KEY` - Your AWS secret key
- `AWS_REGION` (or `AWS_DEFAULT_REGION`) - AWS region
- `DESTINATION_PATH` - Where to save snapshots (migrate command only)

### Optional
- `SNAPSHOT_IDS` - Comma-separated snapshot IDs to download
- `TAG_<KEY>=<value>` - Filter snapshots by tags (e.g., `TAG_Environment=production`)
- `CONCURRENCY` - Number of parallel block downloads (default: 5)
  - `3` = Slower, safer
  - `5` = Balanced (recommended)
  - `8-10` = Faster, more network usage
- `SKIP_EXISTING` - Skip existing files (default: `true`, set to `false` to re-download)
- `OUTPUT_FORMAT` - Output format (default: `raw`)

---

## File Locations

### Scripts
- `migrate-interactive.ts` - Interactive CLI tool
- `migrate-ebs-snapshots.ts` - Command-line migration
- `list-snapshots.ts` - List snapshots utility
- `check-setup.ts` - Setup validator

### Library
- `lib/migrator.ts` - Core EBSSnapshotMigrator class

### Configuration
- `package.json` - Project dependencies and scripts
- `tsconfig.json` - TypeScript configuration
- `.gitignore` - Git ignore rules

### Documentation
- `README.md` - Complete documentation
- `QUICKSTART.md` - Quick start guide
- `DEMO.md` - Interactive mode demo
- `COMMANDS.md` - This file

---

## Development Commands

### Install Dependencies
```bash
bun install
```

### Watch Mode (for development)
```bash
bun run dev
```

### Type Checking
```bash
bun run tsc --noEmit
```

---

## Common Workflows

### First Time Setup
```bash
# 1. Install dependencies
bun install

# 2. Configure AWS credentials
export AWS_ACCESS_KEY_ID="xxx"
export AWS_SECRET_ACCESS_KEY="yyy"

# 3. Check setup
bun run check

# 4. Run interactive migration
bun start
```

### Quick Migration (I know what I want)
```bash
# Set credentials once
export AWS_ACCESS_KEY_ID="xxx"
export AWS_SECRET_ACCESS_KEY="yyy"
export AWS_REGION="us-east-1"

# List snapshots
bun run list

# Migrate specific ones
DESTINATION_PATH=/Volumes/MyDrive \
SNAPSHOT_IDS=snap-xxx,snap-yyy \
bun run migrate
```

### Automated/Scripted Migration
```bash
#!/bin/bash

# Load credentials from file or secrets manager
source ~/.aws/credentials

# Migrate all production snapshots
DESTINATION_PATH="/backup/$(date +%Y-%m-%d)" \
TAG_Environment=production \
CONCURRENCY=8 \
bun run migrate

# Check exit code
if [ $? -eq 0 ]; then
  echo "Migration successful!"
else
  echo "Migration failed!"
  exit 1
fi
```

---

## Tips

1. **Always check setup first**: `bun run check` before migrating
2. **List before migrating**: `bun run list` to see what you have
3. **Start with low concurrency**: Use default (5) first, increase if needed
4. **Monitor disk space**: Check `df -h` during large migrations
5. **Use tags for organization**: Tag your snapshots in AWS for easy filtering
6. **Test with one snapshot**: Try downloading one first before bulk migration

---

## Troubleshooting Commands

### Check AWS Credentials
```bash
aws sts get-caller-identity
```

### Check Disk Space
```bash
df -h /Volumes/YourDrive
```

### Find External Drives (macOS)
```bash
ls -la /Volumes/
```

### Find External Drives (Linux)
```bash
lsblk
df -h | grep media
df -h | grep mnt
```

### Test AWS Connection
```bash
aws ec2 describe-snapshots --owner-ids self --max-results 1
```

### Check IAM Permissions
```bash
aws iam get-user
aws iam list-attached-user-policies --user-name your-username
```

---

## Getting Help

- **Quick start**: See [QUICKSTART.md](./QUICKSTART.md)
- **Interactive demo**: See [DEMO.md](./DEMO.md)
- **Full documentation**: See [README.md](./README.md)
- **Issues**: Check the troubleshooting section in README.md


