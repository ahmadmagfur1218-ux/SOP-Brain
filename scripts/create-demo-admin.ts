#!/usr/bin/env npx tsx
/**
 * Skrip Pembuatan User Admin Demo (Tanpa Menghapus/Menimpa User yang Sudah Ada)
 * -----------------------------------------------------------------------------
 * - Menggunakan mekanisme autentikasi & hashing password scrypt asli dari `server/rbacStore.ts`
 *   (format: scrypt$<16-byte-hex-salt>$<64-byte-hex-key>) — BUKAN teks polos.
 * - Menyimpan ke penyimpanan RBAC lokal (`data/rbac-store.json` atau `DATA_DIR/rbac-store.json`).
 * - Idempoten: tidak menimpa atau menghapus user yang sudah ada.
 *
 * Cara jalankan:
 *   npx tsx scripts/create-demo-admin.ts
 *
 * Opsi opsional:
 *   DEMO_ADMIN_USERNAME=admin_demo DEMO_ADMIN_PASSWORD='PasswordKuat!2026' npx tsx scripts/create-demo-admin.ts
 *   npx tsx scripts/create-demo-admin.ts --reset-password
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'rbac-store.json');

const USERNAME = (process.env.DEMO_ADMIN_USERNAME || 'admin_demo').trim().toLowerCase();
const FULL_NAME = (process.env.DEMO_ADMIN_NAME || 'Administrator Demo').trim();
const EMAIL = (process.env.DEMO_ADMIN_EMAIL || 'admin.demo@nara-demo.local').trim().toLowerCase();
const RESET_PASSWORD = process.argv.includes('--reset-password');

/**
 * Sama persis dengan `hashPassword()` di `server/rbacStore.ts`
 */
function hashPasswordScrypt(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Menghasilkan password acak yang kuat (16 karakter: huruf besar, huruf kecil, angka, simbol)
 */
function generateStrongPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*_-';
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[crypto.randomInt(upper.length)],
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  while (chars.length < 16) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  // Fisher-Yates shuffle dengan crypto.randomInt
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function main() {
  // Pastikan store sudah terinisialisasi (memuat role ADM01 jika file belum ada)
  if (!fs.existsSync(STORE_PATH)) {
    const { listRbacRoles } = await import('../server/rbacStore.ts');
    listRbacRoles();
  }

  const raw = fs.readFileSync(STORE_PATH, 'utf8');
  const store = JSON.parse(raw) as {
    version: number;
    roles: Array<{ id: string; code: string; name: string; isSystemAdmin?: boolean }>;
    users: Array<{
      id: string;
      username: string;
      fullName: string;
      email: string;
      roleId: string;
      passwordHash: string;
      isActive: boolean;
      lastLoginAt: string | null;
      createdAt: string;
      updatedAt: string;
    }>;
    auditLogs: Array<Record<string, unknown>>;
  };

  const adminRole = store.roles.find((r) => r.isSystemAdmin || r.code === 'ADM01');
  if (!adminRole) {
    throw new Error('Role Administrator (ADM01) tidak ditemukan di rbac-store.json.');
  }

  const existing = store.users.find(
    (u) => u.username.toLowerCase() === USERNAME || u.email.toLowerCase() === EMAIL
  );

  const plainPassword = (process.env.DEMO_ADMIN_PASSWORD || '').trim() || generateStrongPassword();
  const passwordHash = hashPasswordScrypt(plainPassword);
  const nowIso = new Date().toISOString();

  if (existing) {
    if (!RESET_PASSWORD) {
      console.log(`User "${existing.username}" sudah ada (id: ${existing.id}) dan TIDAK ditimpa.`);
      console.log('Jalankan dengan flag --reset-password jika ingin memperbarui password user demo ini.');
      return;
    }
    existing.passwordHash = passwordHash;
    existing.roleId = adminRole.id;
    existing.isActive = true;
    existing.updatedAt = nowIso;
    store.auditLogs.unshift({
      id: `aud-${crypto.randomUUID()}`,
      actorId: 'system-cli',
      actorUsername: 'system-cli',
      actorName: 'Skrip Admin Demo',
      actorRoleCode: 'ADM01',
      action: 'USER_PASSWORD_RESET',
      targetType: 'USER',
      targetId: existing.id,
      targetLabel: `${existing.username} (${existing.fullName})`,
      detail: 'Reset password user admin demo melalui scripts/create-demo-admin.ts.',
      createdAt: nowIso,
    });
  } else {
    const newUser = {
      id: `usr-demo-${crypto.randomUUID().slice(0, 8)}`,
      username: USERNAME,
      fullName: FULL_NAME,
      email: EMAIL,
      roleId: adminRole.id,
      passwordHash,
      isActive: true,
      lastLoginAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.users.push(newUser);
    store.auditLogs.unshift({
      id: `aud-${crypto.randomUUID()}`,
      actorId: 'system-cli',
      actorUsername: 'system-cli',
      actorName: 'Skrip Admin Demo',
      actorRoleCode: 'ADM01',
      action: 'USER_CREATE',
      targetType: 'USER',
      targetId: newUser.id,
      targetLabel: `${newUser.username} (${newUser.fullName})`,
      detail: `Pembuatan akun Administrator demo (${adminRole.code} — ${adminRole.name}) tanpa mengubah user eksisting.`,
      createdAt: nowIso,
    });
  }

  // Atomic write dengan izin file 0600
  const tmpPath = `${STORE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);

  console.log('============================================================');
  console.log('USER ADMINISTRATOR DEMO BERHASIL DISIAPKAN');
  console.log('============================================================');
  console.log(`Store Path : ${STORE_PATH}`);
  console.log(`Username   : ${USERNAME}`);
  console.log(`Email      : ${EMAIL}`);
  console.log(`Role       : ${adminRole.code} — ${adminRole.name} (isSystemAdmin=true)`);
  console.log(`Password   : ${plainPassword}`);
  console.log(`Hash Type  : scrypt (salted 16B hex + 64B derived key)`);
  console.log(`Total User : ${store.users.length} (user lama tetap utuh)`);
  console.log('============================================================');
}

main().catch((err) => {
  console.error('Gagal membuat user admin demo:', err);
  process.exit(1);
});
