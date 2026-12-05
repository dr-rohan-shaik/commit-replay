$ErrorActionPreference = "Stop"

# Database connection string from Neon
$dbUrl = "postgresql://neondb_owner:npg_9jgZFiUG8XhW@ep-flat-block-bclmq0ue-pooler.c-16.us-east-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require"

# Set environment variables
$env:DATABASE_URL = $dbUrl
$env:PRISMA_DB_PUSH_FORCE = "true"
$env:PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION = "Running db push with --accept-data-loss as requested by user to provision demo database"

# Navigate to database package
Push-Location "C:\Users\hp\commit-replay\packages\database"

try {
    # Run Prisma db push
    & pnpm exec prisma db push --schema=prisma/schema.prisma --accept-data-loss
    Write-Host "Schema push completed successfully!" -ForegroundColor Green
}
finally {
    Pop-Location
}