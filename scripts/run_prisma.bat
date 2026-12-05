@echo off
set "DATABASE_URL=postgresql://neondb_owner:npg_9jgZFiUG8XhW@ep-flat-block-bclmq0ue-pooler.c-16.us-east-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require"
cd /d "C:\Users\hp\commit-replay\packages\database"
pnpm exec prisma db push --schema=prisma/schema.prisma --accept-data-loss
pause