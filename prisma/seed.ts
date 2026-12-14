import { prisma } from "../lib/prisma";

async function main() {
  const userCount = await prisma.user.count();
  console.log(`SunIQ multi-tenant database ready (${userCount} user accounts).`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Seed error:", err);
    process.exit(1);
  });
