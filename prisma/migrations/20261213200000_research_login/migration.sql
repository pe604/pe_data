-- Research login (SPEC §3.2): a third role, and the Research-list person a Research login is linked to.
ALTER TYPE "Role" ADD VALUE 'RESEARCH';
ALTER TABLE "User" ADD COLUMN "teamMemberId" TEXT;
CREATE UNIQUE INDEX "User_teamMemberId_key" ON "User"("teamMemberId");
ALTER TABLE "User" ADD CONSTRAINT "User_teamMemberId_fkey" FOREIGN KEY ("teamMemberId") REFERENCES "TeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;
