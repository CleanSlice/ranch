// Seed for the RANCH-61 checks: an Owner, two Administrators, a User,
// templates of every audience and one agent a User built from a Users template.
// Run from ranch-61/api with NODE_PATH pointing at the hoisted node_modules.
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const prisma = new PrismaClient();
const PASSWORD = 'Check-047-pass';

async function main() {
  const hash = await bcrypt.hash(PASSWORD, 10);
  const people = [
    { id: 'u-owner', name: 'Olga Owner', email: 'owner@example.test', role: 'Owner' },
    { id: 'u-anna', name: 'Anna Kovacs', email: 'anna@example.test', role: 'Admin' },
    { id: 'u-boris', name: 'Boris Lind', email: 'boris@example.test', role: 'Admin' },
    { id: 'u-ursula', name: 'Ursula Park', email: 'ursula@example.test', role: 'User' },
  ];
  for (const p of people) {
    await prisma.user.upsert({
      where: { id: p.id },
      update: { role: p.role, status: 'active', password: hash },
      create: { ...p, password: hash, status: 'active' },
    });
  }
  const templates = [
    { id: 'tpl-old', name: 'Support desk', audience: 'admins', createdById: null, description: 'Answers customers from the knowledge base.' },
    { id: 'tpl-anna-private', name: 'Research draft', audience: 'private', createdById: 'u-anna', description: 'Still being written.' },
    { id: 'tpl-anna-admins', name: 'Release notes', audience: 'admins', createdById: 'u-anna', description: 'Writes release notes from commits.' },
    { id: 'tpl-anna-users', name: 'Data analyst', audience: 'users', createdById: 'u-anna', description: 'Counts from exports and builds tables.' },
    { id: 'tpl-owner', name: 'Onboarding guide', audience: 'admins', createdById: 'u-owner', description: 'Walks new people through the team.' },
  ];
  for (const t of templates) {
    await prisma.template.upsert({
      where: { id: t.id },
      update: { audience: t.audience, createdById: t.createdById },
      create: { ...t, image: 'ghcr.io/cleanslice/runtime:latest' },
    });
  }
  await prisma.agent.upsert({
    where: { id: 'agent-ursula' },
    update: {},
    create: {
      id: 'agent-ursula',
      name: 'Ursula numbers',
      templateId: 'tpl-anna-users',
      createdById: 'u-ursula',
      status: 'stopped',
    },
  });
  console.log('seeded', people.length, 'people,', templates.length, 'templates, 1 agent');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
