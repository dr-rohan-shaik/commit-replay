// Smoke test: connect to Postgres with the generated Prisma client and round-trip a row.
import { prisma } from "../src/index.ts";

const user = await prisma.user.create({
  data: { email: `smoke-${Date.now()}@example.com`, name: "Smoke Test" },
});
const org = await prisma.organization.create({
  data: { name: "Acme", slug: `acme-${Date.now()}`, ownerId: user.id },
});
const repo = await prisma.repository.create({
  data: { githubId: 1n, name: "sandbox", owner: "acme", organizationId: org.id },
});
const commit = await prisma.commit.create({
  data: {
    sha: "abc123",
    repositoryId: repo.id,
    authorName: "Dev",
    authorEmail: "dev@example.com",
    authorDate: new Date(),
    committerName: "Dev",
    committerEmail: "dev@example.com",
    committerDate: new Date(),
    message: "feat: smoke test commit",
  },
});
const found = await prisma.commit.findUnique({
  where: { sha: "abc123" },
  include: { repository: true },
});
if (!found) throw new Error("commit not found after insert");

console.log("user:", user.id);
console.log("org:", org.id);
console.log("repo:", repo.id);
console.log("commit round-trip:", found.sha, "→ repo", found.repository.name);

await prisma.commit.delete({ where: { sha: "abc123" } });
await prisma.repository.delete({ where: { id: repo.id } });
await prisma.organization.delete({ where: { id: org.id } });
await prisma.user.delete({ where: { id: user.id } });
console.log("cleanup ok — all rows deleted");
await prisma.$disconnect();
