-- DropForeignKey
ALTER TABLE "ChangedFile" DROP CONSTRAINT "ChangedFile_repositoryId_fkey";

-- AddForeignKey
ALTER TABLE "ChangedFile" ADD CONSTRAINT "ChangedFile_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id") ON DELETE CASCADE ON UPDATE CASCADE;
