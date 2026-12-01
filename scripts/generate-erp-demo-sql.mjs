#!/usr/bin/env node
/**
 * Generator Skrip SQL Data Dummy Menyeluruh (Database Terpisah: erp_nara_demo)
 * ---------------------------------------------------------------------------
 * Menghasilkan file `scripts/erp_demo_seed.sql` yang 100% sesuai dengan skema
 * tabel myerpplus yang dibaca oleh NARA AI (m0_*, m1_*, m2_*, m4_*, m5_*, m6_*, m7_*),
 * dengan relasi FK konsisten, jurnal GL seimbang (debit = kredit), dan data fiktif
 * bidang manufaktur komponen otomotif Indonesia (6 bulan terakhir + carry-over).
 *
 * Cara jalankan ulang (opsional):
 *   node scripts/generate-erp-demo-sql.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const OUTPUT_PATH = path.resolve(process.cwd(), 'scripts', 'erp_demo_seed.sql');

// Deterministic PRNG (Mulberry32) so SQL output is 100% reproducible
let seed = 20261201;
function rand() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function randInt(min, max) {
  return Math.floor(rand() * (max - min + 1)) + min;
}
function pick(arr) {
  return arr[Math.floor(rand() * arr.length)];
}

function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}
function sqlNum(val) {
  const n = Number(val);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '0';
}
function pad2(n) {
  return String(n).padStart(2, '0');
}
function pad4(n) {
  return String(n).padStart(4, '0');
}
function addDays(ymd, delta) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}
function clampDate(ymd, maxYmd) {
  return ymd > maxYmd ? maxYmd : ymd;
}

const MAX_DATE = '2026-11-30';
// 6 bulan terakhir (Juni 2026 - November 2026) untuk presentasi yang hidup
const MONTHS = [
  { ym: '2026-06', days: 30, factor: 0.92 },
  { ym: '2026-07', days: 31, factor: 0.98 },
  { ym: '2026-08', days: 31, factor: 1.03 },
  { ym: '2026-09', days: 30, factor: 1.08 },
  { ym: '2026-10', days: 31, factor: 1.14 },
  { ym: '2026-11', days: 30, factor: 1.20 },
];

const lines = [];
const push = (...s) => lines.push(...s);

function emitInsert(table, columns, rows, batchSize = 50) {
  if (!rows.length) return;
  const colSql = columns.map((c) => `\`${c}\``).join(', ');
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    push(`INSERT INTO \`${table}\` (${colSql}) VALUES`);
    chunk.forEach((row, idx) => {
      const vals = row.join(', ');
      push(`  (${vals})${idx === chunk.length - 1 ? ';' : ','}`);
    });
    push('');
  }
}

// ============================================================================
// 0. HEADER & ISOLATED DATABASE CREATION
// ============================================================================
push(
  '-- ============================================================================',
  '-- NARA AI — SKRIP DATA DUMMY MENYELURUH (DATABASE TERPISAH UNTUK DEMO)',
  '-- Database Target : erp_nara_demo (TIDAK menyentuh database live)',
  '-- Bidang Usaha    : PT Nusantara Presisi Manufaktur (Komponen Otomotif — Fiktif)',
  '-- Rentang Data    : Juni 2026 s/d November 2026 (+ Carry-Over < Mar 2026)',
  '-- Dibangkitkan    : scripts/generate-erp-demo-sql.mjs',
  '-- ============================================================================',
  '',
  'SET NAMES utf8mb4;',
  'SET FOREIGN_KEY_CHECKS = 0;',
  'SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";',
  '',
  'CREATE DATABASE IF NOT EXISTS `erp_nara_demo`',
  '  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;',
  'USE `erp_nara_demo`;',
  ''
);

// ============================================================================
// 1. DDL — EXACT MYERPPLUS TABLES USED BY THE APPLICATION
// ============================================================================
push(
  '-- ============================================================================',
  '-- BAGIAN 1: STRUKTUR TABEL (SESUAI SKEMA MYERPPLUS YANG DIBACA APLIKASI)',
  '-- ============================================================================',
  '',
  '-- 1.1 Modul m0 (Status, User & Hak Akses Menu ERP)',
  'DROP TABLE IF EXISTS `m0_role_menu`;',
  'DROP TABLE IF EXISTS `m0_user_role`;',
  'DROP TABLE IF EXISTS `m0_user`;',
  'DROP TABLE IF EXISTS `m0_status`;',
  '',
  'CREATE TABLE `m0_status` (',
  '  `stid` INT NOT NULL PRIMARY KEY,',
  '  `stnama` VARCHAR(50) NOT NULL',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m0_user` (',
  '  `userid` INT NOT NULL PRIMARY KEY,',
  '  `ukode` VARCHAR(50) NOT NULL UNIQUE,',
  '  `unama` VARCHAR(120) NOT NULL,',
  '  `ulevel` INT NOT NULL DEFAULT 1,',
  '  `ugrup` INT NOT NULL DEFAULT 1,',
  '  `uaktif` TINYINT(1) NOT NULL DEFAULT 1',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m0_user_role` (',
  '  `urid` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,',
  '  `userid` INT NOT NULL,',
  '  `role` VARCHAR(80) NOT NULL,',
  '  KEY `idx_ur_user` (`userid`),',
  '  CONSTRAINT `fk_ur_user` FOREIGN KEY (`userid`) REFERENCES `m0_user`(`userid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m0_role_menu` (',
  '  `rmid` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,',
  '  `rmrole` VARCHAR(80) NOT NULL,',
  '  `rmmoduleid` INT NOT NULL,',
  '  `rmmenuid` INT NOT NULL,',
  '  `rmakses` VARCHAR(20) NOT NULL DEFAULT "11111"',
  ') ENGINE=InnoDB;',
  '',
  '-- 1.2 Modul m1 (Master Gudang, Kategori, Barang, Stok, Kontak, COA)',
  'DROP VIEW IF EXISTS `vw_ai_stok_barang`;',
  'DROP TABLE IF EXISTS `m1_item_stock_warehouse`;',
  'DROP TABLE IF EXISTS `m1_item`;',
  'DROP TABLE IF EXISTS `m1_item_category`;',
  'DROP TABLE IF EXISTS `m1_warehouse`;',
  'DROP TABLE IF EXISTS `m1_contact`;',
  'DROP TABLE IF EXISTS `m1_coa`;',
  '',
  'CREATE TABLE `m1_warehouse` (',
  '  `wid` INT NOT NULL PRIMARY KEY,',
  '  `wkode` VARCHAR(40) NOT NULL UNIQUE,',
  '  `wnama` VARCHAR(120) NOT NULL,',
  '  `waktif` TINYINT(1) NOT NULL DEFAULT 1,',
  '  `wisintransit` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `wisfisik` TINYINT(1) NOT NULL DEFAULT 1',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m1_item_category` (',
  '  `icid` INT NOT NULL PRIMARY KEY,',
  '  `ickode` VARCHAR(40) NOT NULL UNIQUE,',
  '  `icnama` VARCHAR(100) NOT NULL',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m1_item` (',
  '  `bid` INT NOT NULL PRIMARY KEY,',
  '  `bkode` VARCHAR(50) NOT NULL UNIQUE,',
  '  `bnama` VARCHAR(180) NOT NULL,',
  '  `bkategori` VARCHAR(60) NOT NULL,',
  '  `bsatuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `bjenis` CHAR(1) NOT NULL DEFAULT "P",',
  '  `baktif` TINYINT(1) NOT NULL DEFAULT 1,',
  '  `bhpp` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `bhargabeli` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `bhargajual` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `bminstok` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `bmaxstok` DECIMAL(18,2) NOT NULL DEFAULT 0',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m1_item_stock_warehouse` (',
  '  `swid` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,',
  '  `idbarang` INT NOT NULL,',
  '  `kgudang` VARCHAR(120) NOT NULL,',
  '  `stok` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  KEY `idx_sw_item` (`idbarang`),',
  '  CONSTRAINT `fk_sw_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m1_contact` (',
  '  `kid` INT NOT NULL PRIMARY KEY,',
  '  `kkode` VARCHAR(40) NOT NULL UNIQUE,',
  '  `knama` VARCHAR(160) NOT NULL,',
  '  `kkategori` VARCHAR(20) NOT NULL,',
  '  `kaktif` TINYINT(1) NOT NULL DEFAULT 1,',
  '  `kemail` VARCHAR(120) DEFAULT NULL,',
  '  `ktelepon` VARCHAR(40) DEFAULT NULL,',
  '  `kalamat` VARCHAR(255) DEFAULT NULL,',
  '  `knegara` VARCHAR(60) DEFAULT "Indonesia",',
  '  `kdivisi` VARCHAR(80) DEFAULT NULL,',
  '  `kjabatan` VARCHAR(80) DEFAULT NULL',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m1_coa` (',
  '  `cnomor` VARCHAR(30) NOT NULL PRIMARY KEY,',
  '  `cnama` VARCHAR(160) NOT NULL,',
  '  `ctipe` INT NOT NULL,',
  '  `cdc` CHAR(1) NOT NULL,',
  '  `cgd` CHAR(1) NOT NULL DEFAULT "D",',
  '  `caktif` TINYINT(1) NOT NULL DEFAULT 1',
  ') ENGINE=InnoDB;',
  '',
  'CREATE OR REPLACE VIEW `vw_ai_stok_barang` AS',
  'SELECT',
  '  i.bkode AS kode_barang,',
  '  i.bnama AS nama_barang,',
  '  s.kgudang AS gudang,',
  '  s.stok AS qty,',
  '  i.bsatuan AS satuan,',
  '  i.bkategori AS kategori,',
  '  i.baktif AS baktif,',
  '  i.bjenis AS bjenis',
  'FROM m1_item_stock_warehouse s',
  'INNER JOIN m1_item i ON i.bid = s.idbarang;',
  '',
  '-- 1.3 Modul m4 (Purchasing: PR, PO, GRN, RI/PI, PRT, VP)',
  'DROP TABLE IF EXISTS `m4_vp_detail`;',
  'DROP TABLE IF EXISTS `m4_vp`;',
  'DROP TABLE IF EXISTS `m4_prt_detail`;',
  'DROP TABLE IF EXISTS `m4_prt`;',
  'DROP TABLE IF EXISTS `m4_ri_detail`;',
  'DROP TABLE IF EXISTS `m4_ri`;',
  'DROP TABLE IF EXISTS `m4_grn_detail`;',
  'DROP TABLE IF EXISTS `m4_grn`;',
  'DROP TABLE IF EXISTS `m4_po_detail`;',
  'DROP TABLE IF EXISTS `m4_po`;',
  'DROP TABLE IF EXISTS `m4_pr_detail`;',
  'DROP TABLE IF EXISTS `m4_pr`;',
  '',
  'CREATE TABLE `m4_pr` (',
  '  `prid` INT NOT NULL PRIMARY KEY,',
  '  `prnotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `prtgl` DATE NOT NULL,',
  '  `prtgldipakai` DATE DEFAULT NULL,',
  '  `prtglapprove` DATE DEFAULT NULL,',
  '  `pruraian` VARCHAR(255) DEFAULT NULL,',
  '  `prgudang` VARCHAR(120) DEFAULT NULL,',
  '  `prkurs` DECIMAL(18,4) NOT NULL DEFAULT 1,',
  '  `prtotaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `prstatuspo` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `prisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `prstatus` INT NOT NULL DEFAULT 2',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_pr_detail` (',
  '  `idprdetail` INT NOT NULL PRIMARY KEY,',
  '  `idpr` INT NOT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_prd_pr` FOREIGN KEY (`idpr`) REFERENCES `m4_pr`(`prid`),',
  '  CONSTRAINT `fk_prd_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_po` (',
  '  `poid` INT NOT NULL PRIMARY KEY,',
  '  `ponotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `poidpr` INT DEFAULT NULL,',
  '  `potgl` DATE NOT NULL,',
  '  `potgldipenuhi` DATE DEFAULT NULL,',
  '  `potglapprove` DATE DEFAULT NULL,',
  '  `posupplier` INT NOT NULL,',
  '  `pogudang` VARCHAR(120) DEFAULT NULL,',
  '  `pomatauang` VARCHAR(10) NOT NULL DEFAULT "IDR",',
  '  `pokurs` DECIMAL(18,4) NOT NULL DEFAULT 1,',
  '  `poasalbarangkategori` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `poasalbarang` VARCHAR(30) NOT NULL DEFAULT "Domestik",',
  '  `pototal` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `pototaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `postatusgrn` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `postatusri` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `poisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `postatus` INT NOT NULL DEFAULT 2,',
  '  CONSTRAINT `fk_po_pr` FOREIGN KEY (`poidpr`) REFERENCES `m4_pr`(`prid`),',
  '  CONSTRAINT `fk_po_sup` FOREIGN KEY (`posupplier`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_po_detail` (',
  '  `idpodetail` INT NOT NULL PRIMARY KEY,',
  '  `idpo` INT NOT NULL,',
  '  `idprdetail` INT DEFAULT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `jmldiskon` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_pod_po` FOREIGN KEY (`idpo`) REFERENCES `m4_po`(`poid`),',
  '  CONSTRAINT `fk_pod_prd` FOREIGN KEY (`idprdetail`) REFERENCES `m4_pr_detail`(`idprdetail`),',
  '  CONSTRAINT `fk_pod_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_grn` (',
  '  `grnid` INT NOT NULL PRIMARY KEY,',
  '  `grnnotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `grnidpr` INT DEFAULT NULL,',
  '  `grnidpo` INT DEFAULT NULL,',
  '  `grntgl` DATE NOT NULL,',
  '  `grnsupplier` INT NOT NULL,',
  '  `grngudang` VARCHAR(120) DEFAULT NULL,',
  '  `grnkurs` DECIMAL(18,4) NOT NULL DEFAULT 1,',
  '  `grntotaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `grnstatusri` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `grnisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `grnstatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_grn_po` FOREIGN KEY (`grnidpo`) REFERENCES `m4_po`(`poid`),',
  '  CONSTRAINT `fk_grn_sup` FOREIGN KEY (`grnsupplier`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_grn_detail` (',
  '  `idgrndetail` INT NOT NULL PRIMARY KEY,',
  '  `idgrn` INT NOT NULL,',
  '  `idprdetail` INT DEFAULT NULL,',
  '  `idpodetail` INT DEFAULT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_grnd_grn` FOREIGN KEY (`idgrn`) REFERENCES `m4_grn`(`grnid`),',
  '  CONSTRAINT `fk_grnd_pod` FOREIGN KEY (`idpodetail`) REFERENCES `m4_po_detail`(`idpodetail`),',
  '  CONSTRAINT `fk_grnd_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_ri` (',
  '  `riid` INT NOT NULL PRIMARY KEY,',
  '  `rinotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `rinoref` VARCHAR(60) DEFAULT NULL,',
  '  `riidpr` INT DEFAULT NULL,',
  '  `riidpo` INT DEFAULT NULL,',
  '  `riidgrn` INT DEFAULT NULL,',
  '  `ritgl` DATE NOT NULL,',
  '  `ritgljatuhtempo` DATE DEFAULT NULL,',
  '  `risupplier` INT NOT NULL,',
  '  `rigudang` VARCHAR(120) DEFAULT NULL,',
  '  `rimatauang` VARCHAR(10) NOT NULL DEFAULT "IDR",',
  '  `rikurs` DECIMAL(18,4) NOT NULL DEFAULT 1,',
  '  `riasalbarangkategori` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `riasalbarang` VARCHAR(30) NOT NULL DEFAULT "Domestik",',
  '  `rihargatermasukpajak` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `ritotal` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `rijmldiskon` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `ritotalpajak1detail` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `ritotalpajak2detail` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `ritotaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `rijmlbayar` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `rijmluangmuka` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `ristatuslunas` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `riisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `ristatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_ri_po` FOREIGN KEY (`riidpo`) REFERENCES `m4_po`(`poid`),',
  '  CONSTRAINT `fk_ri_grn` FOREIGN KEY (`riidgrn`) REFERENCES `m4_grn`(`grnid`),',
  '  CONSTRAINT `fk_ri_sup` FOREIGN KEY (`risupplier`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_ri_detail` (',
  '  `idridetail` INT NOT NULL PRIMARY KEY,',
  '  `idri` INT NOT NULL,',
  '  `idprdetail` INT DEFAULT NULL,',
  '  `idpodetail` INT DEFAULT NULL,',
  '  `idgrndetail` INT DEFAULT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `jmldiskon` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_rid_ri` FOREIGN KEY (`idri`) REFERENCES `m4_ri`(`riid`),',
  '  CONSTRAINT `fk_rid_grnd` FOREIGN KEY (`idgrndetail`) REFERENCES `m4_grn_detail`(`idgrndetail`),',
  '  CONSTRAINT `fk_rid_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_prt` (',
  '  `prtid` INT NOT NULL PRIMARY KEY,',
  '  `prtnotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `prttgl` DATE NOT NULL,',
  '  `prtsupplier` INT NOT NULL,',
  '  `prtgudang` VARCHAR(120) DEFAULT NULL,',
  '  `prtkurs` DECIMAL(18,4) NOT NULL DEFAULT 1,',
  '  `prttotaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `prtstatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_prt_sup` FOREIGN KEY (`prtsupplier`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_prt_detail` (',
  '  `idprtdetail` INT NOT NULL PRIMARY KEY,',
  '  `idprt` INT NOT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_prtd_prt` FOREIGN KEY (`idprt`) REFERENCES `m4_prt`(`prtid`),',
  '  CONSTRAINT `fk_prtd_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_vp` (',
  '  `vpid` INT NOT NULL PRIMARY KEY,',
  '  `vpnotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `vptgl` DATE NOT NULL,',
  '  `vpsupplier` INT NOT NULL,',
  '  `vpkurs` DECIMAL(18,4) NOT NULL DEFAULT 1,',
  '  `vpbayar` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `vptotaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `vpstatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_vp_sup` FOREIGN KEY (`vpsupplier`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m4_vp_detail` (',
  '  `idvpdetail` INT NOT NULL PRIMARY KEY,',
  '  `idvp` INT NOT NULL,',
  '  `idtransaksi` INT NOT NULL,',
  '  `sumber` VARCHAR(20) NOT NULL DEFAULT "RI",',
  '  `jmlbayar` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_vpd_vp` FOREIGN KEY (`idvp`) REFERENCES `m4_vp`(`vpid`),',
  '  CONSTRAINT `fk_vpd_ri` FOREIGN KEY (`idtransaksi`) REFERENCES `m4_ri`(`riid`)',
  ') ENGINE=InnoDB;',
  '',
  '-- 1.4 Modul m5 (Sales: SO, DO, SI, SR)',
  'DROP TABLE IF EXISTS `m5_sr_detail`;',
  'DROP TABLE IF EXISTS `m5_sr`;',
  'DROP TABLE IF EXISTS `m5_si_detail`;',
  'DROP TABLE IF EXISTS `m5_si`;',
  'DROP TABLE IF EXISTS `m5_do_detail`;',
  'DROP TABLE IF EXISTS `m5_do`;',
  'DROP TABLE IF EXISTS `m5_so_detail`;',
  'DROP TABLE IF EXISTS `m5_so`;',
  '',
  'CREATE TABLE `m5_so` (',
  '  `soid` INT NOT NULL PRIMARY KEY,',
  '  `sonotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `sotgl` DATE NOT NULL,',
  '  `sotglkirim` DATE DEFAULT NULL,',
  '  `sotglapprove` DATE DEFAULT NULL,',
  '  `socustomer` INT NOT NULL,',
  '  `sobagianpenjualan` INT DEFAULT NULL,',
  '  `sogudang` VARCHAR(120) DEFAULT NULL,',
  '  `somatauang` VARCHAR(10) NOT NULL DEFAULT "IDR",',
  '  `sokurs` DECIMAL(18,4) NOT NULL DEFAULT 1,',
  '  `sototal` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `sototaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `sostatusdo` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `sostatussi` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `soisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `sostatus` INT NOT NULL DEFAULT 2,',
  '  CONSTRAINT `fk_so_cust` FOREIGN KEY (`socustomer`) REFERENCES `m1_contact`(`kid`),',
  '  CONSTRAINT `fk_so_sls` FOREIGN KEY (`sobagianpenjualan`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m5_so_detail` (',
  '  `idsodetail` INT NOT NULL PRIMARY KEY,',
  '  `idso` INT NOT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `jmldiskon` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_sod_so` FOREIGN KEY (`idso`) REFERENCES `m5_so`(`soid`),',
  '  CONSTRAINT `fk_sod_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m5_do` (',
  '  `doid` INT NOT NULL PRIMARY KEY,',
  '  `donotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `doidso` INT DEFAULT NULL,',
  '  `dotgl` DATE NOT NULL,',
  '  `dotglkirim` DATE DEFAULT NULL,',
  '  `dotglapprove` DATE DEFAULT NULL,',
  '  `docustomer` INT NOT NULL,',
  '  `dogudang` VARCHAR(120) DEFAULT NULL,',
  '  `doekspedisi` VARCHAR(100) DEFAULT NULL,',
  '  `dototaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `dostatussi` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `doisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `dostatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_do_so` FOREIGN KEY (`doidso`) REFERENCES `m5_so`(`soid`),',
  '  CONSTRAINT `fk_do_cust` FOREIGN KEY (`docustomer`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m5_do_detail` (',
  '  `iddodetail` INT NOT NULL PRIMARY KEY,',
  '  `iddo` INT NOT NULL,',
  '  `idsodetail` INT DEFAULT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_dod_do` FOREIGN KEY (`iddo`) REFERENCES `m5_do`(`doid`),',
  '  CONSTRAINT `fk_dod_sod` FOREIGN KEY (`idsodetail`) REFERENCES `m5_so_detail`(`idsodetail`),',
  '  CONSTRAINT `fk_dod_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m5_si` (',
  '  `siid` INT NOT NULL PRIMARY KEY,',
  '  `sinotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `siidso` INT DEFAULT NULL,',
  '  `siiddo` INT DEFAULT NULL,',
  '  `sitgl` DATE NOT NULL,',
  '  `sitgljatuhtempo` DATE DEFAULT NULL,',
  '  `sicustomer` INT NOT NULL,',
  '  `sibagianpenjualan` INT DEFAULT NULL,',
  '  `sigudang` VARCHAR(120) DEFAULT NULL,',
  '  `simatauang` VARCHAR(10) NOT NULL DEFAULT "IDR",',
  '  `sikurs` DECIMAL(18,4) NOT NULL DEFAULT 1,',
  '  `sitotal` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `sitotaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `sijmlbayar` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `sijmluangmuka` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `sistatuslunas` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `siisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `sistatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_si_so` FOREIGN KEY (`siidso`) REFERENCES `m5_so`(`soid`),',
  '  CONSTRAINT `fk_si_do` FOREIGN KEY (`siiddo`) REFERENCES `m5_do`(`doid`),',
  '  CONSTRAINT `fk_si_cust` FOREIGN KEY (`sicustomer`) REFERENCES `m1_contact`(`kid`),',
  '  CONSTRAINT `fk_si_sls` FOREIGN KEY (`sibagianpenjualan`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m5_si_detail` (',
  '  `idsidetail` INT NOT NULL PRIMARY KEY,',
  '  `idsi` INT NOT NULL,',
  '  `iddodetail` INT DEFAULT NULL,',
  '  `idsodetail` INT DEFAULT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `jmldiskon` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `hpp` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_sid_si` FOREIGN KEY (`idsi`) REFERENCES `m5_si`(`siid`),',
  '  CONSTRAINT `fk_sid_dod` FOREIGN KEY (`iddodetail`) REFERENCES `m5_do_detail`(`iddodetail`),',
  '  CONSTRAINT `fk_sid_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m5_sr` (',
  '  `srid` INT NOT NULL PRIMARY KEY,',
  '  `srnotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `sridso` INT DEFAULT NULL,',
  '  `srtgl` DATE NOT NULL,',
  '  `srcustomer` INT NOT NULL,',
  '  `srgudang` VARCHAR(120) DEFAULT NULL,',
  '  `srtotaltransaksi` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `srstatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_sr_cust` FOREIGN KEY (`srcustomer`) REFERENCES `m1_contact`(`kid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m5_sr_detail` (',
  '  `idsrdetail` INT NOT NULL PRIMARY KEY,',
  '  `idsr` INT NOT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `namabarang` VARCHAR(180) NOT NULL,',
  '  `jml` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `satuan` VARCHAR(20) NOT NULL DEFAULT "Pcs",',
  '  `harga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_srd_sr` FOREIGN KEY (`idsr`) REFERENCES `m5_sr`(`srid`),',
  '  CONSTRAINT `fk_srd_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  '-- 1.5 Modul m6 (Production: Work Order / SPK, Output Produksi, Pemakaian Bahan)',
  'DROP TABLE IF EXISTS `m6_material_issue_detail`;',
  'DROP TABLE IF EXISTS `m6_material_issue`;',
  'DROP TABLE IF EXISTS `m6_output_detail`;',
  'DROP TABLE IF EXISTS `m6_output`;',
  'DROP TABLE IF EXISTS `m6_wo_detail`;',
  'DROP TABLE IF EXISTS `m6_wo`;',
  '',
  'CREATE TABLE `m6_wo` (',
  '  `woid` INT NOT NULL PRIMARY KEY,',
  '  `wonotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `woidso` INT DEFAULT NULL,',
  '  `wotgl` DATE NOT NULL,',
  '  `wotglselesai` DATE DEFAULT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `wojmltarget` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `wojmlhasil` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `wojmlreject` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `woisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `wostatus` INT NOT NULL DEFAULT 2,',
  '  CONSTRAINT `fk_wo_so` FOREIGN KEY (`woidso`) REFERENCES `m5_so`(`soid`),',
  '  CONSTRAINT `fk_wo_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m6_wo_detail` (',
  '  `idwodetail` INT NOT NULL PRIMARY KEY,',
  '  `idwo` INT NOT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `jmltarget` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `jmlhasil` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_wod_wo` FOREIGN KEY (`idwo`) REFERENCES `m6_wo`(`woid`),',
  '  CONSTRAINT `fk_wod_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m6_output` (',
  '  `outid` INT NOT NULL PRIMARY KEY,',
  '  `outnotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `outidwo` INT NOT NULL,',
  '  `outtgl` DATE NOT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `outjmlhasil` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `outjmlreject` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `outstatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_out_wo` FOREIGN KEY (`outidwo`) REFERENCES `m6_wo`(`woid`),',
  '  CONSTRAINT `fk_out_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m6_material_issue` (',
  '  `miid` INT NOT NULL PRIMARY KEY,',
  '  `minotransaksi` VARCHAR(50) NOT NULL UNIQUE,',
  '  `miidwo` INT NOT NULL,',
  '  `mitgl` DATE NOT NULL,',
  '  `idbarang` INT NOT NULL,',
  '  `mijmlrencana` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `mijmlpakai` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `mitotalbiaya` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `mistatus` INT NOT NULL DEFAULT 4,',
  '  CONSTRAINT `fk_mi_wo` FOREIGN KEY (`miidwo`) REFERENCES `m6_wo`(`woid`),',
  '  CONSTRAINT `fk_mi_item` FOREIGN KEY (`idbarang`) REFERENCES `m1_item`(`bid`)',
  ') ENGINE=InnoDB;',
  '',
  '-- 1.6 Modul m7 (Fixed Assets & Penyusutan)',
  'DROP VIEW IF EXISTS `m7_asset_v`;',
  'DROP TABLE IF EXISTS `m7_asset_depreciation`;',
  'DROP TABLE IF EXISTS `m7_asset`;',
  'DROP TABLE IF EXISTS `m7_asset_category`;',
  'DROP TABLE IF EXISTS `m7_depreciation_category`;',
  '',
  'CREATE TABLE `m7_asset_category` (',
  '  `acid` INT NOT NULL PRIMARY KEY,',
  '  `ackode` VARCHAR(30) NOT NULL UNIQUE,',
  '  `acnama` VARCHAR(100) NOT NULL',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m7_depreciation_category` (',
  '  `dcid` INT NOT NULL PRIMARY KEY,',
  '  `dckode` VARCHAR(30) NOT NULL UNIQUE,',
  '  `dcnama` VARCHAR(100) NOT NULL',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m7_asset` (',
  '  `aid` INT NOT NULL PRIMARY KEY,',
  '  `akode` VARCHAR(50) NOT NULL UNIQUE,',
  '  `anama` VARCHAR(180) NOT NULL,',
  '  `akategori` VARCHAR(30) NOT NULL,',
  '  `acabang` VARCHAR(80) DEFAULT "Pabrik Cikarang",',
  '  `alokasi` VARCHAR(100) DEFAULT NULL,',
  '  `adivisi` VARCHAR(80) DEFAULT NULL,',
  '  `anomor` VARCHAR(80) DEFAULT NULL,',
  '  `acatatan` VARCHAR(255) DEFAULT NULL,',
  '  `atglbeli` DATE NOT NULL,',
  '  `atglpakai` DATE NOT NULL,',
  '  `atglpensiun` DATE DEFAULT NULL,',
  '  `ajml` DECIMAL(12,2) NOT NULL DEFAULT 1,',
  '  `asatuan` VARCHAR(20) NOT NULL DEFAULT "Unit",',
  '  `amatauang` VARCHAR(10) NOT NULL DEFAULT "IDR",',
  '  `aharga` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `ahargabeli` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `anilairesidu` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `aumurekonomis` INT NOT NULL DEFAULT 60,',
  '  `ametode` VARCHAR(30) NOT NULL DEFAULT "SL",',
  '  `abebanperbln` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `apenyusutanke` INT NOT NULL DEFAULT 0,',
  '  `aakumulasibeban` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `anilaibuku` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `arekasset` VARCHAR(30) DEFAULT NULL,',
  '  `arekakumdepresiasi` VARCHAR(30) DEFAULT NULL,',
  '  `arekdepresiasi` VARCHAR(30) DEFAULT NULL,',
  '  `adispose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `aisclose` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `aintangible` TINYINT(1) NOT NULL DEFAULT 0,',
  '  `astatus` INT NOT NULL DEFAULT 4',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m7_asset_depreciation` (',
  '  `adid` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,',
  '  `idaset` INT NOT NULL,',
  '  `tglpenyusutan` DATE NOT NULL,',
  '  `penyusutanke` INT NOT NULL,',
  '  `nilaipenyusutan` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  CONSTRAINT `fk_ad_asset` FOREIGN KEY (`idaset`) REFERENCES `m7_asset`(`aid`)',
  ') ENGINE=InnoDB;',
  '',
  'CREATE OR REPLACE VIEW `m7_asset_v` AS',
  'SELECT a.*, c.acnama AS akategorinama, d.dcnama AS ametodenama, coa.cnama AS arekassetnama',
  'FROM m7_asset a',
  'LEFT JOIN m7_asset_category c ON c.ackode = a.akategori',
  'LEFT JOIN m7_depreciation_category d ON d.dckode = a.ametode',
  'LEFT JOIN m1_coa coa ON coa.cnomor = a.arekasset;',
  '',
  '-- 1.7 Modul m2 (General Ledger & Periode Akuntansi)',
  'DROP TABLE IF EXISTS `m2_transaction_journal`;',
  'DROP TABLE IF EXISTS `m2_accounting_period`;',
  '',
  'CREATE TABLE `m2_accounting_period` (',
  '  `apid` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,',
  '  `aptahun` INT NOT NULL,',
  '  `apbulan` INT NOT NULL,',
  '  `apstatus` TINYINT(1) NOT NULL DEFAULT 1',
  ') ENGINE=InnoDB;',
  '',
  'CREATE TABLE `m2_transaction_journal` (',
  '  `tid` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,',
  '  `tnotransaksi` VARCHAR(60) NOT NULL,',
  '  `ttgl` DATE NOT NULL,',
  '  `tnorek` VARCHAR(30) NOT NULL,',
  '  `tkontak` INT DEFAULT NULL,',
  '  `turaian` VARCHAR(255) DEFAULT NULL,',
  '  `tdebit` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `tkredit` DECIMAL(18,2) NOT NULL DEFAULT 0,',
  '  `tposting` TINYINT(1) NOT NULL DEFAULT 1,',
  '  `tstatus` INT NOT NULL DEFAULT 4,',
  '  KEY `idx_gl_tgl` (`ttgl`),',
  '  KEY `idx_gl_norek` (`tnorek`),',
  '  CONSTRAINT `fk_gl_coa` FOREIGN KEY (`tnorek`) REFERENCES `m1_coa`(`cnomor`)',
  ') ENGINE=InnoDB;',
  ''
);

// ============================================================================
// 2. SEED MASTER DATA (m0_*, m1_*)
// ============================================================================
push(
  '-- ============================================================================',
  '-- BAGIAN 2: DATA MASTER (m0_*, m1_*) — 100% FIKTIF',
  '-- ============================================================================',
  ''
);

emitInsert('m0_status', ['stid', 'stnama'], [
  ['0', sqlStr('Draft')],
  ['1', sqlStr('Need Approve')],
  ['2', sqlStr('Approved')],
  ['3', sqlStr('Inprogress')],
  ['4', sqlStr('Complete')],
  ['5', sqlStr('Revision')],
  ['6', sqlStr('Reject')],
  ['7', sqlStr('Close')],
  ['12', sqlStr('Delete')],
]);

emitInsert('m0_user', ['userid', 'ukode', 'unama', 'ulevel', 'ugrup', 'uaktif'], [
  ['1', sqlStr('ADM01'), sqlStr('Administrator ERP Demo'), '9', '1', '1'],
  ['2', sqlStr('PUR01'), sqlStr('Bagus Prasetiyo'), '5', '2', '1'],
  ['3', sqlStr('PUR02'), sqlStr('Nadia Puspitasari'), '3', '2', '1'],
  ['4', sqlStr('SLS01'), sqlStr('Raka Mahendra'), '5', '3', '1'],
  ['5', sqlStr('FIN01'), sqlStr('Ratna Wulandari'), '5', '4', '1'],
  ['6', sqlStr('WH01'), sqlStr('Darmawan Putra'), '3', '5', '1'],
]);

emitInsert('m0_user_role', ['userid', 'role'], [
  ['1', sqlStr('Administrator')],
  ['2', sqlStr('Purchasing Manager')],
  ['3', sqlStr('Purchasing Staff')],
  ['4', sqlStr('Sales Supervisor')],
  ['5', sqlStr('Finance AP')],
  ['6', sqlStr('Warehouse Admin')],
]);

emitInsert('m0_role_menu', ['rmrole', 'rmmoduleid', 'rmmenuid', 'rmakses'], [
  [sqlStr('Administrator'), '4', '3', sqlStr('11111')],
  [sqlStr('Administrator'), '4', '7', sqlStr('11111')],
  [sqlStr('Administrator'), '4', '10', sqlStr('11111')],
  [sqlStr('Administrator'), '4', '11', sqlStr('11111')],
  [sqlStr('Administrator'), '4', '15', sqlStr('11111')],
  [sqlStr('Purchasing Manager'), '4', '3', sqlStr('11111')],
  [sqlStr('Purchasing Manager'), '4', '7', sqlStr('11111')],
  [sqlStr('Purchasing Manager'), '4', '10', sqlStr('11111')],
  [sqlStr('Purchasing Manager'), '4', '11', sqlStr('11111')],
  [sqlStr('Purchasing Staff'), '4', '3', sqlStr('11100')],
  [sqlStr('Purchasing Staff'), '4', '7', sqlStr('11100')],
  [sqlStr('Warehouse Admin'), '4', '10', sqlStr('11100')],
  [sqlStr('Finance AP'), '4', '11', sqlStr('11110')],
  [sqlStr('Finance AP'), '4', '15', sqlStr('11111')],
]);

const WAREHOUSES = [
  { id: 1, code: 'GD-FG', name: 'Gudang Finished Goods', active: 1, intransit: 0, fisik: 1 },
  { id: 2, code: 'GD-RM', name: 'Gudang Raw Material', active: 1, intransit: 0, fisik: 1 },
  { id: 3, code: 'GD-WIP', name: 'Gudang WIP Produksi', active: 1, intransit: 0, fisik: 1 },
  { id: 4, code: 'GD-PKG', name: 'Gudang Packaging & Sparepart', active: 1, intransit: 0, fisik: 1 },
  { id: 5, code: 'GD-INTRANSIT', name: 'Gudang Intransit', active: 1, intransit: 1, fisik: 0 },
];

emitInsert(
  'm1_warehouse',
  ['wid', 'wkode', 'wnama', 'waktif', 'wisintransit', 'wisfisik'],
  WAREHOUSES.map((w) => [
    String(w.id),
    sqlStr(w.code),
    sqlStr(w.name),
    String(w.active),
    String(w.intransit),
    String(w.fisik),
  ])
);

emitInsert('m1_item_category', ['icid', 'ickode', 'icnama'], [
  ['1', sqlStr('FG'), sqlStr('Finished Goods')],
  ['2', sqlStr('WIP'), sqlStr('Work In Process')],
  ['3', sqlStr('RM'), sqlStr('Raw Material')],
  ['4', sqlStr('PKG'), sqlStr('Packaging')],
  ['5', sqlStr('SP'), sqlStr('Sparepart & Tooling')],
]);

// 45 Items (40 Active baktif=1 + 5 Inactive baktif=0 for filter verification)
const ITEMS = [
  // Finished Goods (FG) — 16 aktif
  { id: 101, code: 'FG-HL-LH01', name: 'BRKT HEAD LAMP, LH (SERIES-A)', cat: 'FG', unit: 'Pcs', active: 1, hpp: 82000, buy: 0, sell: 128000, min: 150, max: 1200, wh: 'Gudang Finished Goods' },
  { id: 102, code: 'FG-HL-RH01', name: 'BRKT HEAD LAMP, RH (SERIES-A)', cat: 'FG', unit: 'Pcs', active: 1, hpp: 82000, buy: 0, sell: 128000, min: 150, max: 1200, wh: 'Gudang Finished Goods' },
  { id: 103, code: 'FG-RD-LH02', name: 'BRKT-RR SIDE RADAR, LH', cat: 'FG', unit: 'Pcs', active: 1, hpp: 95000, buy: 0, sell: 149000, min: 120, max: 900, wh: 'Gudang Finished Goods' },
  { id: 104, code: 'FG-RD-RH02', name: 'BRKT-RR SIDE RADAR, RH', cat: 'FG', unit: 'Pcs', active: 1, hpp: 95000, buy: 0, sell: 149000, min: 120, max: 900, wh: 'Gudang Finished Goods' },
  { id: 105, code: 'FG-GN-LH03', name: 'GARNISH FR PILLAR, LH', cat: 'FG', unit: 'Pcs', active: 1, hpp: 68000, buy: 0, sell: 109000, min: 200, max: 1500, wh: 'Gudang Finished Goods' },
  { id: 106, code: 'FG-GN-RH03', name: 'GARNISH FR PILLAR, RH', cat: 'FG', unit: 'Pcs', active: 1, hpp: 68000, buy: 0, sell: 109000, min: 200, max: 1500, wh: 'Gudang Finished Goods' },
  { id: 107, code: 'FG-CV-LH04', name: 'COVER MIRROR FR LH (INJECTION)', cat: 'FG', unit: 'Pcs', active: 1, hpp: 54000, buy: 0, sell: 89000, min: 250, max: 1800, wh: 'Gudang Finished Goods' },
  { id: 108, code: 'FG-CV-RH04', name: 'COVER MIRROR FR RH (INJECTION)', cat: 'FG', unit: 'Pcs', active: 1, hpp: 54000, buy: 0, sell: 89000, min: 250, max: 1800, wh: 'Gudang Finished Goods' },
  { id: 109, code: 'FG-BS-LH05', name: 'BASE CONSOLE FR, LH', cat: 'FG', unit: 'Pcs', active: 1, hpp: 112000, buy: 0, sell: 175000, min: 100, max: 800, wh: 'Gudang Finished Goods' },
  { id: 110, code: 'FG-BS-RH05', name: 'BASE CONSOLE FR, RH', cat: 'FG', unit: 'Pcs', active: 1, hpp: 112000, buy: 0, sell: 175000, min: 100, max: 800, wh: 'Gudang Finished Goods' },
  { id: 111, code: 'FG-GR-FR06', name: 'GRILLE RADIATOR LOWER BLACK', cat: 'FG', unit: 'Pcs', active: 1, hpp: 145000, buy: 0, sell: 225000, min: 80, max: 600, wh: 'Gudang Finished Goods' },
  { id: 112, code: 'FG-HS-RR07', name: 'HOUSING LAMP REAR COMBINATION', cat: 'FG', unit: 'Pcs', active: 1, hpp: 118000, buy: 0, sell: 185000, min: 90, max: 700, wh: 'Gudang Finished Goods' },
  { id: 113, code: 'FG-DC-IN08', name: 'DUCT AIR INTAKE UPPER', cat: 'FG', unit: 'Pcs', active: 1, hpp: 76000, buy: 0, sell: 122000, min: 140, max: 1000, wh: 'Gudang Finished Goods' },
  { id: 114, code: 'FG-PK-RR09', name: 'PACKING SEAL REAR DOOR LH/RH', cat: 'FG', unit: 'Set', active: 1, hpp: 41000, buy: 0, sell: 68000, min: 300, max: 2000, wh: 'Gudang Finished Goods' },
  { id: 115, code: 'FG-BP-FR10', name: 'RETAINER BUMPER FRONT SIDE', cat: 'FG', unit: 'Pcs', active: 1, hpp: 38000, buy: 0, sell: 62000, min: 250, max: 1600, wh: 'Gudang Finished Goods' },
  { id: 116, code: 'FG-TR-DR11', name: 'TRIM PANEL DOOR UPPER MATTE', cat: 'FG', unit: 'Pcs', active: 1, hpp: 132000, buy: 0, sell: 205000, min: 100, max: 750, wh: 'Gudang Finished Goods' },
  // Raw Materials (RM) — 12 aktif
  { id: 201, code: 'RM-ABS-757', name: 'RESIN ABS HI-IMPACT NATURAL (25KG)', cat: 'RM', unit: 'Kg', active: 1, hpp: 32500, buy: 32500, sell: 0, min: 1500, max: 12000, wh: 'Gudang Raw Material' },
  { id: 202, code: 'RM-PP-T20', name: 'RESIN PP TALC 20% BLACK COMPOUND', cat: 'RM', unit: 'Kg', active: 1, hpp: 28000, buy: 28000, sell: 0, min: 2000, max: 15000, wh: 'Gudang Raw Material' },
  { id: 203, code: 'RM-PC-UV1', name: 'POLYCARBONATE OPTICAL UV GRADE', cat: 'RM', unit: 'Kg', active: 1, hpp: 58000, buy: 58000, sell: 0, min: 600, max: 5000, wh: 'Gudang Raw Material' },
  { id: 204, code: 'RM-PA6-GF30', name: 'NYLON PA6 GLASS FIBER 30% BLACK', cat: 'RM', unit: 'Kg', active: 1, hpp: 64000, buy: 64000, sell: 0, min: 500, max: 4500, wh: 'Gudang Raw Material' },
  { id: 205, code: 'RM-MB-BLK', name: 'MASTERBATCH JET BLACK AUTOMOTIVE', cat: 'RM', unit: 'Kg', active: 1, hpp: 92000, buy: 92000, sell: 0, min: 150, max: 1200, wh: 'Gudang Raw Material' },
  { id: 206, code: 'RM-MB-SLV', name: 'MASTERBATCH METALLIC SILVER M2', cat: 'RM', unit: 'Kg', active: 1, hpp: 135000, buy: 135000, sell: 0, min: 80, max: 600, wh: 'Gudang Raw Material' },
  { id: 207, code: 'RM-ST-CLIP', name: 'STEEL SPRING CLIP M6 ZINC PLATED', cat: 'RM', unit: 'Pcs', active: 1, hpp: 1250, buy: 1250, sell: 0, min: 5000, max: 40000, wh: 'Gudang Raw Material' },
  { id: 208, code: 'RM-INS-M5', name: 'BRASS INSERT NUT M5 KNURLED', cat: 'RM', unit: 'Pcs', active: 1, hpp: 1850, buy: 1850, sell: 0, min: 4000, max: 35000, wh: 'Gudang Raw Material' },
  { id: 209, code: 'RM-EPDM-03', name: 'RUBBER SEAL EPDM ADHESIVE 3MM', cat: 'RM', unit: 'Roll', active: 1, hpp: 148000, buy: 148000, sell: 0, min: 60, max: 450, wh: 'Gudang Raw Material' },
  { id: 210, code: 'RM-PAINT-2K', name: 'CAT PU 2K PIANO BLACK GLOSSY', cat: 'RM', unit: 'Liter', active: 1, hpp: 185000, buy: 185000, sell: 0, min: 100, max: 800, wh: 'Gudang Raw Material' },
  { id: 211, code: 'RM-THIN-PU', name: 'THINNER PU SLOW DRY GRADE A', cat: 'RM', unit: 'Liter', active: 1, hpp: 48000, buy: 48000, sell: 0, min: 120, max: 1000, wh: 'Gudang Raw Material' },
  { id: 212, code: 'RM-TPE-65A', name: 'RESIN TPE SHORE 65A WEATHERSTRIP', cat: 'RM', unit: 'Kg', active: 1, hpp: 51000, buy: 51000, sell: 0, min: 400, max: 3000, wh: 'Gudang Raw Material' },
  // WIP — 4 aktif
  { id: 301, code: 'WIP-CV-RAW', name: 'SUB-ASSY COVER MIRROR UNPAINTED', cat: 'WIP', unit: 'Pcs', active: 1, hpp: 36000, buy: 0, sell: 0, min: 100, max: 1000, wh: 'Gudang WIP Produksi' },
  { id: 302, code: 'WIP-GR-RAW', name: 'SUB-ASSY GRILLE MOLDED RAW', cat: 'WIP', unit: 'Pcs', active: 1, hpp: 98000, buy: 0, sell: 0, min: 60, max: 600, wh: 'Gudang WIP Produksi' },
  { id: 303, code: 'WIP-BS-RAW', name: 'SUB-ASSY BASE CONSOLE UNTRIMMED', cat: 'WIP', unit: 'Pcs', active: 1, hpp: 74000, buy: 0, sell: 0, min: 80, max: 700, wh: 'Gudang WIP Produksi' },
  { id: 304, code: 'WIP-TR-RAW', name: 'SUB-ASSY TRIM PANEL PRIMER', cat: 'WIP', unit: 'Pcs', active: 1, hpp: 88000, buy: 0, sell: 0, min: 70, max: 650, wh: 'Gudang WIP Produksi' },
  // Packaging & Sparepart — 8 aktif
  { id: 401, code: 'PKG-CTN-A1', name: 'KARTON BOX DOUBLE WALL 60x40x35', cat: 'PKG', unit: 'Pcs', active: 1, hpp: 16500, buy: 16500, sell: 0, min: 500, max: 4000, wh: 'Gudang Packaging & Sparepart' },
  { id: 402, code: 'PKG-POLY-B2', name: 'POLYBAG ANTI-SCRATCH PE 35x50', cat: 'PKG', unit: 'Pack', active: 1, hpp: 42000, buy: 42000, sell: 0, min: 150, max: 1200, wh: 'Gudang Packaging & Sparepart' },
  { id: 403, code: 'PKG-PART-C3', name: 'PARTISI IMPRABOARD 12 SLOT', cat: 'PKG', unit: 'Set', active: 1, hpp: 34000, buy: 34000, sell: 0, min: 200, max: 1500, wh: 'Gudang Packaging & Sparepart' },
  { id: 404, code: 'PKG-LBL-BC', name: 'LABEL BARCODE THERMAL 100x50MM', cat: 'PKG', unit: 'Roll', active: 1, hpp: 55000, buy: 55000, sell: 0, min: 40, max: 350, wh: 'Gudang Packaging & Sparepart' },
  { id: 405, code: 'SP-HTR-BAND', name: 'HEATER BAND NOZZLE 220V 450W', cat: 'SP', unit: 'Pcs', active: 1, hpp: 245000, buy: 245000, sell: 0, min: 10, max: 60, wh: 'Gudang Packaging & Sparepart' },
  { id: 406, code: 'SP-EJC-PIN', name: 'EJECTOR PIN SKH51 DIA 4x200MM', cat: 'SP', unit: 'Pcs', active: 1, hpp: 68000, buy: 68000, sell: 0, min: 25, max: 150, wh: 'Gudang Packaging & Sparepart' },
  { id: 407, code: 'SP-OIL-HYD', name: 'OLI HIDROLIK ISO VG 46 (PAIL 20L)', cat: 'SP', unit: 'Pail', active: 1, hpp: 890000, buy: 890000, sell: 0, min: 6, max: 35, wh: 'Gudang Packaging & Sparepart' },
  { id: 408, code: 'SP-MOLD-CLN', name: 'MOLD CLEANER & RUST PREVENTIVE', cat: 'SP', unit: 'Kaleng', active: 1, hpp: 95000, buy: 95000, sell: 0, min: 24, max: 180, wh: 'Gudang Packaging & Sparepart' },
  // 5 Inactive Items (baktif = 0) — HARUS otomatis dikecualikan di UI Stok!
  { id: 901, code: 'FG-OLD-001', name: '[DISCONTINUE] COVER LAMP MODEL 2021 LH', cat: 'FG', unit: 'Pcs', active: 0, hpp: 45000, buy: 0, sell: 70000, min: 0, max: 0, wh: 'Gudang Finished Goods' },
  { id: 902, code: 'FG-OLD-002', name: '[DISCONTINUE] COVER LAMP MODEL 2021 RH', cat: 'FG', unit: 'Pcs', active: 0, hpp: 45000, buy: 0, sell: 70000, min: 0, max: 0, wh: 'Gudang Finished Goods' },
  { id: 903, code: 'RM-OLD-003', name: '[NON-AKTIF] RESIN PVC LEGACY GRADE', cat: 'RM', unit: 'Kg', active: 0, hpp: 22000, buy: 22000, sell: 0, min: 0, max: 0, wh: 'Gudang Raw Material' },
  { id: 904, code: 'PKG-OLD-004', name: '[NON-AKTIF] KARTON MODEL LAMA 2022', cat: 'PKG', unit: 'Pcs', active: 0, hpp: 12000, buy: 12000, sell: 0, min: 0, max: 0, wh: 'Gudang Packaging & Sparepart' },
  { id: 905, code: 'SP-OLD-005', name: '[NON-AKTIF] NOZZLE MESIN 80T LAMA', cat: 'SP', unit: 'Pcs', active: 0, hpp: 180000, buy: 180000, sell: 0, min: 0, max: 0, wh: 'Gudang Packaging & Sparepart' },
];

emitInsert(
  'm1_item',
  ['bid', 'bkode', 'bnama', 'bkategori', 'bsatuan', 'bjenis', 'baktif', 'bhpp', 'bhargabeli', 'bhargajual', 'bminstok', 'bmaxstok'],
  ITEMS.map((it) => [
    String(it.id),
    sqlStr(it.code),
    sqlStr(it.name),
    sqlStr(it.cat),
    sqlStr(it.unit),
    sqlStr('P'),
    String(it.active),
    sqlNum(it.hpp),
    sqlNum(it.buy),
    sqlNum(it.sell),
    sqlNum(it.min),
    sqlNum(it.max),
  ])
);

// Stock distribution across physical warehouses + Gudang Intransit (varied health states)
const stockRows = [];
ITEMS.forEach((it, idx) => {
  let qty;
  if (it.active === 0) {
    qty = 250; // Inactive items still have legacy rows in DB to verify baktif=1 filter works!
  } else if (idx % 13 === 0) {
    qty = 0; // Out of stock
  } else if (idx % 7 === 0) {
    qty = Math.max(2, Math.round(it.min * 0.45)); // Low stock
  } else if (idx % 11 === 0) {
    qty = Math.round(it.max * 1.18); // Overstock
  } else {
    qty = randInt(Math.max(10, Math.round(it.min * 1.2)), Math.max(30, Math.round(it.max * 0.85)));
  }
  stockRows.push([String(it.id), sqlStr(it.wh), sqlNum(qty)]);

  // Add realistic Gudang Intransit rows for 8 active FG items (already DO, not yet SI)
  if (it.cat === 'FG' && it.active === 1 && it.id <= 108) {
    stockRows.push([String(it.id), sqlStr('Gudang Intransit'), sqlNum(randInt(40, 180))]);
  }
});
emitInsert('m1_item_stock_warehouse', ['idbarang', 'kgudang', 'stok'], stockRows);

// Contacts: 12 Customers (C), 10 Suppliers (S: 7 Domestic + 3 Import), 8 Employees/Salesman (K)
const CUSTOMERS = [
  { id: 1001, code: 'CUST-001', name: 'PT Astra Kencana Otomotif', city: 'Karawang' },
  { id: 1002, code: 'CUST-002', name: 'PT Mitra Karoseri Nusantara', city: 'Bekasi' },
  { id: 1003, code: 'CUST-003', name: 'PT Surya Komponen Motor', city: 'Cikarang' },
  { id: 1004, code: 'CUST-004', name: 'PT Prima Mandiri Perakitan', city: 'Tangerang' },
  { id: 1005, code: 'CUST-005', name: 'PT Jaya Sentosa Autoparts', city: 'Jakarta Utara' },
  { id: 1006, code: 'CUST-006', name: 'PT Buana Teknik Presisi', city: 'Purwakarta' },
  { id: 1007, code: 'CUST-007', name: 'PT Indo Mobil Sejahtera Tbk', city: 'Cikampek' },
  { id: 1008, code: 'CUST-008', name: 'PT Karya Logam & Plastik Abadi', city: 'Surabaya' },
  { id: 1009, code: 'CUST-009', name: 'PT Harapan Baru Elektronika', city: 'Semarang' },
  { id: 1010, code: 'CUST-010', name: 'PT Cipta Sinergi Industri', city: 'Bandung' },
  { id: 1011, code: 'CUST-011', name: 'PT Bintang Timur Distribusi', city: 'Makassar' },
  { id: 1012, code: 'CUST-012', name: 'PT Graha Suku Cadang Prima', city: 'Medan' },
];

const SUPPLIERS = [
  { id: 2001, code: 'SUP-D01', name: 'PT Polimer Nusantara Sentosa', isImport: 0, curr: 'IDR', kurs: 1, country: 'Indonesia' },
  { id: 2002, code: 'SUP-D02', name: 'PT Kimia Plastindo Utama', isImport: 0, curr: 'IDR', kurs: 1, country: 'Indonesia' },
  { id: 2003, code: 'SUP-D03', name: 'PT Warna Masterbatch Jaya', isImport: 0, curr: 'IDR', kurs: 1, country: 'Indonesia' },
  { id: 2004, code: 'SUP-D04', name: 'PT Logam Presisi Fastener', isImport: 0, curr: 'IDR', kurs: 1, country: 'Indonesia' },
  { id: 2005, code: 'SUP-D05', name: 'PT Kemasan Karton Sejahtera', isImport: 0, curr: 'IDR', kurs: 1, country: 'Indonesia' },
  { id: 2006, code: 'SUP-D06', name: 'PT Cat & Pelapis Indochem', isImport: 0, curr: 'IDR', kurs: 1, country: 'Indonesia' },
  { id: 2007, code: 'SUP-D07', name: 'CV Teknik Mold & Sparepart', isImport: 0, curr: 'IDR', kurs: 1, country: 'Indonesia' },
  { id: 2008, code: 'SUP-I01', name: 'Nippon Polymer Trading Co., Ltd.', isImport: 1, curr: 'USD', kurs: 15850, country: 'Jepang' },
  { id: 2009, code: 'SUP-I02', name: 'Formosa Engineering Resin Corp.', isImport: 1, curr: 'USD', kurs: 15900, country: 'Taiwan' },
  { id: 2010, code: 'SUP-I03', name: 'Kansai Precision Steel & Pin Ltd.', isImport: 1, curr: 'JPY', kurs: 106, country: 'Jepang' },
];

const EMPLOYEES = [
  { id: 3001, code: 'EMP-001', name: 'Raka Mahendra', div: 'Sales & Marketing', title: 'Senior Account Executive', isSales: true },
  { id: 3002, code: 'EMP-002', name: 'Citra Lestari', div: 'Sales & Marketing', title: 'Key Account OEM', isSales: true },
  { id: 3003, code: 'EMP-003', name: 'Dimas Nugroho', div: 'Sales & Marketing', title: 'Sales Executive Regional', isSales: true },
  { id: 3004, code: 'EMP-004', name: 'Farah Salsabila', div: 'Sales & Marketing', title: 'Account Executive Aftermarket', isSales: true },
  { id: 3005, code: 'EMP-005', name: 'Bayu Kurniawan', div: 'Sales & Marketing', title: 'Sales Engineer', isSales: true },
  { id: 3006, code: 'EMP-006', name: 'Bagus Prasetiyo', div: 'Purchasing', title: 'Purchasing Manager', isSales: false },
  { id: 3007, code: 'EMP-007', name: 'Ratna Wulandari', div: 'Finance & Accounting', title: 'Finance Supervisor', isSales: false },
  { id: 3008, code: 'EMP-008', name: 'Darmawan Putra', div: 'PPIC & Gudang', title: 'Kepala Gudang', isSales: false },
];
const SALESMEN = EMPLOYEES.filter((e) => e.isSales);

const contactRows = [
  ...CUSTOMERS.map((c) => [
    String(c.id),
    sqlStr(c.code),
    sqlStr(c.name),
    sqlStr('C'),
    '1',
    sqlStr(`procurement@${c.code.toLowerCase()}.example.co.id`),
    sqlStr(`021-5550-${String(c.id).slice(-4)}`),
    sqlStr(`Kawasan Industri ${c.city}, Jawa`),
    sqlStr('Indonesia'),
    'NULL',
    'NULL',
  ]),
  ...SUPPLIERS.map((s) => [
    String(s.id),
    sqlStr(s.code),
    sqlStr(s.name),
    sqlStr('S'),
    '1',
    sqlStr(`sales@${s.code.toLowerCase()}.example.com`),
    sqlStr(s.isImport ? `+81-3-5550-${String(s.id).slice(-4)}` : `021-8890-${String(s.id).slice(-4)}`),
    sqlStr(s.isImport ? `Industrial District, ${s.country}` : 'Kawasan Industri Jababeka, Bekasi'),
    sqlStr(s.country),
    'NULL',
    'NULL',
  ]),
  ...EMPLOYEES.map((e) => [
    String(e.id),
    sqlStr(e.code),
    sqlStr(e.name),
    sqlStr('K'),
    '1',
    sqlStr(`${e.code.toLowerCase()}@nusantarapresisi.example.co.id`),
    sqlStr(`0812-0000-${String(e.id).slice(-4)}`),
    sqlStr('Cikarang Selatan, Bekasi'),
    sqlStr('Indonesia'),
    sqlStr(e.div),
    sqlStr(e.title),
  ]),
];

emitInsert(
  'm1_contact',
  ['kid', 'kkode', 'knama', 'kkategori', 'kaktif', 'kemail', 'ktelepon', 'kalamat', 'knegara', 'kdivisi', 'kjabatan'],
  contactRows
);

// Chart of Accounts (m1_coa) matching exact ctipe & cnomor rules in erpMysql.ts
const COA_LIST = [
  // Balance Sheet (ctipe 0..10)
  ['110101', 'Kas Kecil Operasional', 0, 'D'],
  ['110102', 'Bank Mandiri Operasional IDR', 1, 'D'],
  ['110103', 'Bank BCA Bisnis USD/IDR', 1, 'D'],
  ['110201', 'Piutang Usaha Customer', 2, 'D'],
  ['110401', 'Persediaan Barang Jadi (FG)', 3, 'D'],
  ['110402', 'Persediaan Bahan Baku (RM)', 3, 'D'],
  ['110403', 'Persediaan Barang Dalam Proses (WIP)', 3, 'D'],
  ['110501', 'PPN Masukan & Biaya Dibayar Dimuka', 4, 'D'],
  ['120101', 'Aset Tetap — Mesin & Peralatan Pabrik', 5, 'D'],
  ['120102', 'Aset Tetap — Cetakan / Mold Produksi', 5, 'D'],
  ['120103', 'Aset Tetap — Kendaraan & Forklift', 5, 'D'],
  ['120104', 'Aset Tetap — Bangunan & Peralatan Kantor', 5, 'D'],
  ['120201', 'Akumulasi Penyusutan Mesin & Mold', 6, 'C'],
  ['120202', 'Akumulasi Penyusutan Kendaraan & Kantor', 6, 'C'],
  ['210101', 'Hutang Usaha Supplier Domestik', 7, 'C'],
  ['210103', 'Hutang Usaha Supplier Impor', 7, 'C'],
  ['210201', 'Hutang PPN Keluaran & Pajak Terutang', 8, 'C'],
  ['210202', 'Beban Gaji & Utilitas Masih Harus Dibayar', 8, 'C'],
  ['220101', 'Pinjaman Investasi Mesin Bank Jangka Panjang', 9, 'C'],
  ['310101', 'Modal Disetor Pemegang Saham', 10, 'C'],
  ['320101', 'Laba Ditahan Periode Sebelumnya', 10, 'C'],
  // Profit & Loss (ctipe 11..17)
  ['410101', 'Penjualan Komponen Otomotif OEM', 11, 'C'],
  ['410102', 'Penjualan Suku Cadang Aftermarket', 11, 'C'],
  ['410201', 'Retur Penjualan', 11, 'D'],
  ['510102', 'Diskon Pembelian Bahan Baku', 12, 'C'],
  ['510103', 'Retur Pembelian Bahan Baku', 12, 'C'],
  ['520104', 'Pembelian Bahan Baku Impor', 12, 'D'],
  ['520105', 'Pembelian Bahan Baku & Kemasan Domestik', 12, 'D'],
  ['530101', 'Biaya Tenaga Kerja Langsung Produksi', 12, 'D'],
  ['540101', 'Biaya Overhead Pabrik — Listrik & Utilitas', 12, 'D'],
  ['540102', 'Biaya Penyusutan Mesin & Mold Produksi', 12, 'D'],
  ['540103', 'Biaya Maintenance & Perawatan Mesin', 12, 'D'],
  ['610101', 'Beban Gaji & Tunjangan Staf Kantor', 13, 'D'],
  ['610102', 'Beban Pemasaran, Pengiriman & Ekspedisi', 13, 'D'],
  ['610103', 'Beban Penyusutan Kendaraan & Peralatan Kantor', 13, 'D'],
  ['610104', 'Beban Umum, IT & Administrasi', 13, 'D'],
  ['710101', 'Pendapatan Jasa Giro & Selisih Kurs', 14, 'C'],
  ['720101', 'Beban Bunga Pinjaman Bank', 15, 'D'],
  ['810101', 'Taksiran Pajak Penghasilan Badan (PPh 25/29)', 17, 'D'],
];

emitInsert(
  'm1_coa',
  ['cnomor', 'cnama', 'ctipe', 'cdc', 'cgd', 'caktif'],
  COA_LIST.map(([no, nama, tipe, dc]) => [sqlStr(no), sqlStr(nama), String(tipe), sqlStr(dc), sqlStr('D'), '1'])
);

// ============================================================================
// 3. GENERATE PURCHASING TRANSACTIONS (m4_*) — 6 MONTHS + CARRY-OVER
// ============================================================================
const BUY_ITEMS = ITEMS.filter((it) => it.active === 1 && it.buy > 0);
const prRows = [];
const prDetRows = [];
const poRows = [];
const poDetRows = [];
const grnRows = [];
const grnDetRows = [];
const riRows = [];
const riDetRows = [];
const prtRows = [];
const prtDetRows = [];
const vpRows = [];
const vpDetRows = [];
const glRows = [];

function pushGl(docNo, date, norek, kontakId, desc, debit, credit) {
  if (debit <= 0 && credit <= 0) return;
  glRows.push([
    sqlStr(docNo),
    sqlStr(date),
    sqlStr(norek),
    kontakId ? String(kontakId) : 'NULL',
    sqlStr(desc),
    sqlNum(debit),
    sqlNum(credit),
    '1',
    '4',
  ]);
}

// 3.0 Opening Balance Sheet Journals (2026-06-01) — Balanced Debit = Credit
// Assets = 28.500.000.000 | Liabilities + Equity = 28.500.000.000
pushGl('JV-OPEN-2026', '2026-06-01', '110101', null, 'Saldo Awal Kas Kecil', 185000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '110102', null, 'Saldo Awal Bank Mandiri Operasional', 4650000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '110103', null, 'Saldo Awal Bank BCA Bisnis', 2480000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '110401', null, 'Saldo Awal Persediaan Finished Goods', 3450000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '110402', null, 'Saldo Awal Persediaan Raw Material', 2680000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '110403', null, 'Saldo Awal Persediaan WIP', 920000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '110501', null, 'Saldo Awal Biaya Dibayar Dimuka', 435000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '120101', null, 'Saldo Awal Mesin & Peralatan Pabrik', 8400000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '120102', null, 'Saldo Awal Cetakan / Mold', 2950000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '120103', null, 'Saldo Awal Kendaraan & Forklift', 1650000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '120104', null, 'Saldo Awal Bangunan & Kantor', 3200000000, 0);
pushGl('JV-OPEN-2026', '2026-06-01', '120201', null, 'Saldo Awal Akumulasi Penyusutan Mesin & Mold', 0, 2980000000);
pushGl('JV-OPEN-2026', '2026-06-01', '120202', null, 'Saldo Awal Akumulasi Penyusutan Kendaraan & Kantor', 0, 1120000000);
pushGl('JV-OPEN-2026', '2026-06-01', '210201', null, 'Saldo Awal Pajak Terutang', 0, 420000000);
pushGl('JV-OPEN-2026', '2026-06-01', '210202', null, 'Saldo Awal Beban Masih Harus Dibayar', 0, 380000000);
pushGl('JV-OPEN-2026', '2026-06-01', '220101', null, 'Saldo Awal Pinjaman Investasi Mesin', 0, 4600000000);
pushGl('JV-OPEN-2026', '2026-06-01', '310101', null, 'Saldo Awal Modal Disetor', 0, 15000000000);
pushGl('JV-OPEN-2026', '2026-06-01', '320101', null, 'Saldo Awal Laba Ditahan', 0, 6500000000);

let prId = 1, prdId = 1, poId = 1, podId = 1, grnId = 1, grndId = 1, riId = 1, ridId = 1, prtId = 1, prtdId = 1, vpId = 1, vpdId = 1;

// 3.1 Carry-Over AP Invoices (< 2026-03-01) so Carry-Over AP Aging works realistically
for (let c = 0; c < 4; c++) {
  const sup = SUPPLIERS[c % 7];
  const dt = `2026-02-${pad2(10 + c * 4)}`;
  const due = addDays(dt, 30);
  const dpp = randInt(45, 135) * 1_000_000;
  const tax = Math.round(dpp * 0.11);
  const total = dpp + tax;
  const paid = c % 2 === 0 ? Math.round(total * 0.4) : 0;
  const docNo = `RI/2026/02/${pad4(riId)}`;
  riRows.push([
    String(riId), sqlStr(docNo), sqlStr(`INV-SUP-CO-${riId}`), 'NULL', 'NULL', 'NULL',
    sqlStr(dt), sqlStr(due), String(sup.id), sqlStr('Gudang Raw Material'),
    sqlStr('IDR'), '1', '0', sqlStr('Domestik'), '0',
    sqlNum(dpp), '0', sqlNum(tax), '0', sqlNum(total), sqlNum(paid), '0', '0', '0', '4',
  ]);
  const it = BUY_ITEMS[c % BUY_ITEMS.length];
  const qty = Math.max(10, Math.round(dpp / it.buy));
  riDetRows.push([
    String(ridId++), String(riId), 'NULL', 'NULL', 'NULL', String(it.id),
    sqlStr(it.name), sqlNum(qty), sqlStr(it.unit), sqlNum(it.buy), '0',
  ]);
  // Carry-over AP GL entry (before 2026-03-01)
  pushGl(docNo, dt, '110402', sup.id, `Carry-over Pembelian ${sup.name}`, dpp + tax - paid, 0);
  pushGl(docNo, dt, '210101', sup.id, `Carry-over Hutang Usaha ${sup.name}`, 0, dpp + tax - paid);
  riId++;
}

// 3.2 Monthly Purchasing Flow (June - November 2026): PR -> PO -> GRN -> RI -> VP + PRT
MONTHS.forEach((m, mIdx) => {
  const prPerMonth = 10;
  const poPerMonth = 14; // 10 from PR + 4 direct PO
  const monthPrList = [];

  for (let i = 0; i < prPerMonth; i++) {
    const day = randInt(1, Math.min(24, m.days));
    const prDate = `${m.ym}-${pad2(day)}`;
    const needDate = clampDate(addDays(prDate, randInt(7, 14)), '2026-12-20');
    const isLatestPending = mIdx === MONTHS.length - 1 && i >= prPerMonth - 2;
    const isNeedApprove = mIdx === MONTHS.length - 1 && i === prPerMonth - 3;
    const prStatus = isNeedApprove ? 1 : isLatestPending ? 2 : 4;
    const prStatusPo = isLatestPending || isNeedApprove ? 0 : 1;
    const prIsClose = prStatus === 4 ? 1 : 0;

    const lineCount = randInt(1, 2);
    let prTotal = 0;
    const details = [];
    for (let l = 0; l < lineCount; l++) {
      const it = BUY_ITEMS[(mIdx * 7 + i * 3 + l) % BUY_ITEMS.length];
      const qty = it.unit === 'Kg' ? randInt(400, 2200) : it.unit === 'Pcs' && it.buy < 5000 ? randInt(3000, 12000) : randInt(20, 180);
      const price = Math.round(it.buy * (0.97 + mIdx * 0.012 + rand() * 0.04));
      prTotal += qty * price;
      const curPrdId = prdId++;
      details.push({ curPrdId, it, qty, price });
      prDetRows.push([
        String(curPrdId), String(prId), String(it.id), sqlStr(it.name), sqlNum(qty), sqlStr(it.unit), sqlNum(price),
      ]);
    }

    const prNo = `PR/${m.ym.replace('-', '/')}/${pad4(prId)}`;
    prRows.push([
      String(prId), sqlStr(prNo), sqlStr(prDate), sqlStr(needDate),
      prStatus >= 2 ? sqlStr(addDays(prDate, 1)) : 'NULL',
      sqlStr(`Kebutuhan Material Produksi Bulan ${m.ym}`),
      sqlStr(details[0].it.wh), '1', sqlNum(prTotal),
      String(prStatusPo), String(prIsClose), String(prStatus),
    ]);

    if (!isLatestPending && !isNeedApprove) {
      monthPrList.push({ prId, prDate, details });
    }
    prId++;
  }

  // Create 14 POs per month (first 7-8 linked to PRs, rest direct replenishment POs)
  for (let p = 0; p < poPerMonth; p++) {
    const linkedPr = p < monthPrList.length ? monthPrList[p] : null;
    const sup = SUPPLIERS[(mIdx * 3 + p) % SUPPLIERS.length];
    const poDate = linkedPr
      ? clampDate(addDays(linkedPr.prDate, randInt(1, 3)), MAX_DATE)
      : `${m.ym}-${pad2(randInt(2, Math.min(26, m.days)))}`;
    const expectedDate = clampDate(addDays(poDate, sup.isImport ? randInt(10, 18) : randInt(4, 10)), '2026-12-20');

    // Make last month have realistic open POs (Approved / Inprogress / Need Approve) for pending notifications
    let poStatus = 4;
    let poIsClose = 1;
    let makeGrn = true;
    let makeRi = true;
    if (mIdx === MONTHS.length - 1 && p === poPerMonth - 1) {
      poStatus = 1; poIsClose = 0; makeGrn = false; makeRi = false; // Need Approve
    } else if (mIdx === MONTHS.length - 1 && p >= poPerMonth - 4) {
      poStatus = p % 2 === 0 ? 2 : 3; poIsClose = 0; makeGrn = false; makeRi = false; // Approved / Inprogress open PO
    } else if (mIdx === MONTHS.length - 2 && p === poPerMonth - 1) {
      poStatus = 3; poIsClose = 0; makeGrn = true; makeRi = false; // GRN done, waiting RI
    }

    const lineItems = linkedPr
      ? linkedPr.details
      : [1, 2].slice(0, randInt(1, 2)).map((k) => {
          const it = BUY_ITEMS[(mIdx * 5 + p * 2 + k) % BUY_ITEMS.length];
          const qty = it.unit === 'Kg' ? randInt(500, 2600) : it.unit === 'Pcs' && it.buy < 5000 ? randInt(4000, 15000) : randInt(25, 220);
          const price = Math.round(it.buy * (0.98 + mIdx * 0.014 + rand() * 0.04));
          return { curPrdId: null, it, qty, price };
        });

    let poSubOrig = 0;
    let poDiscOrig = 0;
    const poDetails = [];
    for (const li of lineItems) {
      const unitPriceOrig = sup.kurs > 1 ? Math.round((li.price / sup.kurs) * 100) / 100 : li.price;
      const lineSub = li.qty * unitPriceOrig;
      const disc = p % 4 === 0 ? Math.round(lineSub * 0.02 * 100) / 100 : 0;
      poSubOrig += lineSub;
      poDiscOrig += disc;
      const curPodId = podId++;
      poDetails.push({ curPodId, curPrdId: li.curPrdId, it: li.it, qty: li.qty, unitPriceOrig, disc });
      poDetRows.push([
        String(curPodId), String(poId), li.curPrdId ? String(li.curPrdId) : 'NULL',
        String(li.it.id), sqlStr(li.it.name), sqlNum(li.qty), sqlStr(li.it.unit),
        sqlNum(unitPriceOrig), sqlNum(disc),
      ]);
    }
    const poTaxOrig = sup.isImport ? 0 : Math.round((poSubOrig - poDiscOrig) * 0.11 * 100) / 100;
    const poTotalOrig = poSubOrig - poDiscOrig + poTaxOrig;
    const poNo = `PO/${m.ym.replace('-', '/')}/${pad4(poId)}`;

    poRows.push([
      String(poId), sqlStr(poNo), linkedPr ? String(linkedPr.prId) : 'NULL',
      sqlStr(poDate), sqlStr(expectedDate),
      poStatus >= 2 ? sqlStr(addDays(poDate, 1)) : 'NULL',
      String(sup.id), sqlStr(poDetails[0].it.wh), sqlStr(sup.curr), sqlNum(sup.kurs),
      String(sup.isImport), sqlStr(sup.isImport ? 'Impor' : 'Domestik'),
      sqlNum(poSubOrig), sqlNum(poTotalOrig),
      makeGrn ? '1' : '0', makeRi ? '1' : '0', String(poIsClose), String(poStatus),
    ]);

    if (makeGrn) {
      // 82% on-time receiving, 18% slightly late (for realistic OTD & Lead Time BI)
      const isLate = (p + mIdx) % 6 === 0;
      const grnDate = clampDate(
        isLate ? addDays(expectedDate, randInt(1, 5)) : addDays(poDate, randInt(2, Math.max(3, sup.isImport ? 12 : 6))),
        MAX_DATE
      );
      const grnNo = `GRN/${m.ym.replace('-', '/')}/${pad4(grnId)}`;
      const grnDetails = [];
      let grnTotalOrig = 0;

      for (const pd of poDetails) {
        // Occasional minor qty variance (for Mismatch BI)
        const recQty = (p + mIdx) % 9 === 0 ? Math.max(1, Math.round(pd.qty * 0.96)) : pd.qty;
        grnTotalOrig += recQty * pd.unitPriceOrig;
        const curGrndId = grndId++;
        grnDetails.push({ curGrndId, pd, recQty });
        grnDetRows.push([
          String(curGrndId), String(grnId), pd.curPrdId ? String(pd.curPrdId) : 'NULL',
          String(pd.curPodId), String(pd.it.id), sqlStr(pd.it.name), sqlNum(recQty),
          sqlStr(pd.it.unit), sqlNum(pd.unitPriceOrig),
        ]);
      }

      const grnIsClose = makeRi ? 1 : 0;
      const grnStatus = makeRi ? 4 : 2;
      grnRows.push([
        String(grnId), sqlStr(grnNo), linkedPr ? String(linkedPr.prId) : 'NULL', String(poId),
        sqlStr(grnDate), String(sup.id), sqlStr(poDetails[0].it.wh), sqlNum(sup.kurs),
        sqlNum(grnTotalOrig), makeRi ? '1' : '0', String(grnIsClose), String(grnStatus),
      ]);

      if (makeRi) {
        const riDate = clampDate(addDays(grnDate, randInt(0, 3)), MAX_DATE);
        const dueDate = addDays(riDate, 30);
        const riSubOrig = grnTotalOrig;
        const riDiscOrig = poDiscOrig;
        const riDppOrig = Math.max(0, riSubOrig - riDiscOrig);
        const riTaxOrig = sup.isImport ? 0 : Math.round(riDppOrig * 0.11 * 100) / 100;
        const riTotalOrig = riDppOrig + riTaxOrig;

        // Payment status: older months mostly paid, recent months partially unpaid/overdue
        const isPaid = mIdx <= 2 ? (p % 7 !== 0) : mIdx === 3 ? (p % 4 !== 0) : mIdx === 4 ? (p % 3 !== 0) : (p % 2 === 0);
        const paidOrig = isPaid ? riTotalOrig : (p % 2 === 0 ? Math.round(riTotalOrig * 0.35 * 100) / 100 : 0);
        const riNo = `RI/${m.ym.replace('-', '/')}/${pad4(riId)}`;

        riRows.push([
          String(riId), sqlStr(riNo), sqlStr(`SUP-INV-${m.ym.replace('-', '')}-${pad4(riId)}`),
          linkedPr ? String(linkedPr.prId) : 'NULL', String(poId), String(grnId),
          sqlStr(riDate), sqlStr(dueDate), String(sup.id), sqlStr(poDetails[0].it.wh),
          sqlStr(sup.curr), sqlNum(sup.kurs), String(sup.isImport), sqlStr(sup.isImport ? 'Impor' : 'Domestik'),
          '0', sqlNum(riSubOrig), sqlNum(riDiscOrig), sqlNum(riTaxOrig), '0',
          sqlNum(riTotalOrig), sqlNum(paidOrig), '0', isPaid ? '1' : '0', isPaid ? '1' : '0', '4',
        ]);

        for (const gd of grnDetails) {
          riDetRows.push([
            String(ridId++), String(riId), gd.pd.curPrdId ? String(gd.pd.curPrdId) : 'NULL',
            String(gd.pd.curPodId), String(gd.curGrndId), String(gd.pd.it.id),
            sqlStr(gd.pd.it.name), sqlNum(gd.recQty), sqlStr(gd.pd.it.unit),
            sqlNum(gd.pd.unitPriceOrig), sqlNum(gd.pd.disc),
          ]);
        }

        // Balanced GL Journal for Purchasing Invoice (reconciles 100% with Purchasing GL 520105/520104/510102 & AP 210101/210103)
        const dppIdr = Math.round(riSubOrig * sup.kurs);
        const discIdr = Math.round(riDiscOrig * sup.kurs);
        const taxIdr = Math.round(riTaxOrig * sup.kurs);
        const totalIdr = dppIdr - discIdr + taxIdr;
        const purchAcc = sup.isImport ? '520104' : '520105';
        const apAcc = sup.isImport ? '210103' : '210101';
        pushGl(riNo, riDate, purchAcc, sup.id, `Pembelian ${sup.isImport ? 'Impor' : 'Domestik'} ${sup.name}`, dppIdr, 0);
        if (taxIdr > 0) pushGl(riNo, riDate, '110501', sup.id, `PPN Masukan ${riNo}`, taxIdr, 0);
        if (discIdr > 0) pushGl(riNo, riDate, '510102', sup.id, `Diskon Pembelian ${riNo}`, 0, discIdr);
        pushGl(riNo, riDate, apAcc, sup.id, `Hutang Usaha ${sup.name}`, 0, totalIdr);

        // Vendor Payment (m4_vp + m4_vp_detail + GL Cash Out)
        if (paidOrig > 0) {
          const vpDate = clampDate(addDays(riDate, randInt(7, 25)), MAX_DATE);
          const vpNo = `VP/${m.ym.replace('-', '/')}/${pad4(vpId)}`;
          const paidIdr = Math.round(paidOrig * sup.kurs);
          vpRows.push([
            String(vpId), sqlStr(vpNo), sqlStr(vpDate), String(sup.id),
            sqlNum(sup.kurs), sqlNum(paidOrig), sqlNum(paidOrig), '4',
          ]);
          vpDetRows.push([
            String(vpdId++), String(vpId), String(riId), sqlStr('RI'), sqlNum(paidOrig),
          ]);
          pushGl(vpNo, vpDate, apAcc, sup.id, `Pelunasan Hutang ${riNo}`, paidIdr, 0);
          pushGl(vpNo, vpDate, sup.isImport ? '110103' : '110102', sup.id, `Transfer Bank ke ${sup.name}`, 0, paidIdr);
          vpId++;
        }

        // Occasional Purchase Return (1-2 per month)
        if (p === 3 || (mIdx % 2 === 1 && p === 9)) {
          const prtDate = clampDate(addDays(riDate, 2), MAX_DATE);
          const firstGd = grnDetails[0];
          const retQty = Math.max(1, Math.round(firstGd.recQty * 0.05));
          const retOrig = Math.round(retQty * firstGd.pd.unitPriceOrig * 100) / 100;
          const retIdr = Math.round(retOrig * sup.kurs);
          const prtNo = `PRT/${m.ym.replace('-', '/')}/${pad4(prtId)}`;
          prtRows.push([
            String(prtId), sqlStr(prtNo), sqlStr(prtDate), String(sup.id),
            sqlStr(firstGd.pd.it.wh), sqlNum(sup.kurs), sqlNum(retOrig), '4',
          ]);
          prtDetRows.push([
            String(prtdId++), String(prtId), String(firstGd.pd.it.id),
            sqlStr(firstGd.pd.it.name), sqlNum(retQty), sqlStr(firstGd.pd.it.unit),
            sqlNum(firstGd.pd.unitPriceOrig),
          ]);
          pushGl(prtNo, prtDate, apAcc, sup.id, `Retur Pembelian ke ${sup.name}`, retIdr, 0);
          pushGl(prtNo, prtDate, '510103', sup.id, `Kredit Retur Pembelian ${prtNo}`, 0, retIdr);
          prtId++;
        }

        riId++;
      }
      grnId++;
    }
    poId++;
  }
});

// ============================================================================
// 4. GENERATE SALES (m5_*) & PRODUCTION (m6_*) — 6 MONTHS + CARRY-OVER
// ============================================================================
const FG_ITEMS = ITEMS.filter((it) => it.active === 1 && it.cat === 'FG');
const RM_ITEMS = ITEMS.filter((it) => it.active === 1 && it.cat === 'RM');
const EXPEDITIONS = ['PT Lintas Logistik Express', 'Armada Internal Cikarang', 'PT Sinar Cargo Nusantara', 'PT Cepat Trans Jawa'];

const soRows = [];
const soDetRows = [];
const doRows = [];
const doDetRows = [];
const siRows = [];
const siDetRows = [];
const srRows = [];
const srDetRows = [];
const woRows = [];
const woDetRows = [];
const outRows = [];
const miRows = [];

let soId = 1, sodId = 1, doId = 1, dodId = 1, siId = 1, sidId = 1, srId = 1, srdId = 1;
let woId = 1, wodId = 1, outId = 1, miId = 1;

// 4.1 Carry-Over AR Invoices (< 2026-03-01) for realistic Salesman Overdue & Aging
for (let c = 0; c < 5; c++) {
  const cust = CUSTOMERS[c % CUSTOMERS.length];
  const sls = SALESMEN[c % SALESMEN.length];
  const dt = `2026-02-${pad2(6 + c * 4)}`;
  const due = addDays(dt, 30);
  const fg = FG_ITEMS[c % FG_ITEMS.length];
  const qty = randInt(250, 650);
  const total = qty * fg.sell;
  const paid = c % 2 === 0 ? Math.round(total * 0.45) : 0;
  const siNo = `SI/2026/02/${pad4(siId)}`;
  siRows.push([
    String(siId), sqlStr(siNo), 'NULL', 'NULL', sqlStr(dt), sqlStr(due),
    String(cust.id), String(sls.id), sqlStr('Gudang Finished Goods'),
    sqlStr('IDR'), '1', sqlNum(total), sqlNum(total), sqlNum(paid), '0', '0', '0', '4',
  ]);
  siDetRows.push([
    String(sidId++), String(siId), 'NULL', 'NULL', String(fg.id),
    sqlStr(fg.name), sqlNum(qty), sqlStr(fg.unit), sqlNum(fg.sell), '0', sqlNum(fg.hpp),
  ]);
  pushGl(siNo, dt, '110201', cust.id, `Carry-over Piutang ${cust.name}`, total - paid, 0);
  pushGl(siNo, dt, '320101', cust.id, `Penyesuaian Saldo Awal Piutang ${siNo}`, 0, total - paid);
  siId++;
}

// 4.2 Monthly Sales & Linked Production Flow (June - November 2026)
MONTHS.forEach((m, mIdx) => {
  const soPerMonth = 20; // 120 SO total across 6 months
  for (let s = 0; s < soPerMonth; s++) {
    // Distribute across active customers with realistic growth & occasional churn pattern
    const custPoolSize = Math.min(CUSTOMERS.length, 8 + Math.floor(mIdx * 0.8));
    const cust = CUSTOMERS[(s * 3 + mIdx) % custPoolSize];
    const sls = SALESMEN[(s + mIdx) % SALESMEN.length];
    const day = randInt(1, Math.min(25, m.days));
    const soDate = `${m.ym}-${pad2(day)}`;
    const shipTarget = clampDate(addDays(soDate, randInt(4, 10)), '2026-12-18');

    // Status mix: last month has open SO (Need Approve, Approved, Inprogress) + open DO -> SI
    let soStatus = 4;
    let soIsClose = 1;
    let makeDo = true;
    let makeSi = true;
    if (mIdx === MONTHS.length - 1 && s >= soPerMonth - 2) {
      soStatus = s === soPerMonth - 1 ? 1 : 2; // Need Approve / Approved open SO
      soIsClose = 0; makeDo = false; makeSi = false;
    } else if (mIdx === MONTHS.length - 1 && s >= soPerMonth - 4) {
      soStatus = 3; soIsClose = 0; makeDo = true; makeSi = false; // DO shipped (Intransit), waiting SI
    } else if (mIdx === MONTHS.length - 2 && s === soPerMonth - 1) {
      soStatus = 3; soIsClose = 0; makeDo = true; makeSi = false;
    }

    const lineCount = randInt(1, 2);
    const soDetails = [];
    let soSub = 0;
    let soDisc = 0;
    for (let l = 0; l < lineCount; l++) {
      const fg = FG_ITEMS[(mIdx * 5 + s * 2 + l) % FG_ITEMS.length];
      const qty = Math.round(randInt(180, 620) * m.factor);
      // Slight CPI upward trend (+0.8%/month)
      const price = Math.round(fg.sell * (1 + mIdx * 0.008));
      const disc = s % 5 === 0 ? Math.round(qty * price * 0.02) : 0;
      soSub += qty * price;
      soDisc += disc;
      const curSodId = sodId++;
      soDetails.push({ curSodId, fg, qty, price, disc });
      soDetRows.push([
        String(curSodId), String(soId), String(fg.id), sqlStr(fg.name),
        sqlNum(qty), sqlStr(fg.unit), sqlNum(price), sqlNum(disc),
      ]);
    }
    const soTotal = soSub - soDisc;
    const soNo = `SO/${m.ym.replace('-', '/')}/${pad4(soId)}`;

    soRows.push([
      String(soId), sqlStr(soNo), sqlStr(soDate), sqlStr(shipTarget),
      soStatus >= 2 ? sqlStr(addDays(soDate, 1)) : 'NULL',
      String(cust.id), String(sls.id), sqlStr('Gudang Finished Goods'),
      sqlStr('IDR'), '1', sqlNum(soSub), sqlNum(soTotal),
      makeDo ? '1' : '0', makeSi ? '1' : '0', String(soIsClose), String(soStatus),
    ]);

    // Linked Work Order / SPK (75% of SOs trigger a linked WO + 3 unlinked MTS WOs per month)
    if (s < 15) {
      const primary = soDetails[0];
      const woDate = clampDate(addDays(soDate, 1), MAX_DATE);
      const woTargetDate = clampDate(addDays(woDate, randInt(3, 7)), '2026-12-18');
      let woStatus = 4;
      let woIsClose = 1;
      let actualQty = primary.qty;
      let rejectQty = Math.max(0, Math.round(primary.qty * (0.008 + rand() * 0.015)));
      if (mIdx === MONTHS.length - 1 && s >= 12) {
        woStatus = s === 14 ? 2 : 3; // Backlog Approved / Inprogress
        woIsClose = 0;
        actualQty = woStatus === 2 ? 0 : Math.round(primary.qty * 0.65);
        rejectQty = woStatus === 2 ? 0 : Math.round(actualQty * 0.012);
      } else if (mIdx === MONTHS.length - 1 && s === 11) {
        woStatus = 0; // Draft (harus otomatis tidak dihitung di BI Backlog!)
        woIsClose = 0; actualQty = 0; rejectQty = 0;
      }

      const woNo = `WO/${m.ym.replace('-', '/')}/${pad4(woId)}`;
      woRows.push([
        String(woId), sqlStr(woNo), String(soId), sqlStr(woDate), sqlStr(woTargetDate),
        String(primary.fg.id), sqlNum(primary.qty), sqlNum(actualQty), sqlNum(rejectQty),
        String(woIsClose), String(woStatus),
      ]);
      woDetRows.push([
        String(wodId++), String(woId), String(primary.fg.id), sqlNum(primary.qty), sqlNum(actualQty),
      ]);

      if (actualQty > 0) {
        const outDate = clampDate(addDays(woDate, randInt(2, 5)), MAX_DATE);
        outRows.push([
          String(outId), sqlStr(`OUT/${m.ym.replace('-', '/')}/${pad4(outId)}`),
          String(woId), sqlStr(outDate), String(primary.fg.id),
          sqlNum(actualQty), sqlNum(rejectQty), '4',
        ]);
        outId++;

        const rm = RM_ITEMS[(woId + mIdx) % RM_ITEMS.length];
        const planMat = Math.max(10, Math.round(primary.qty * 0.42));
        const actMat = Math.round(planMat * (0.98 + rand() * 0.05));
        const matCost = actMat * rm.hpp;
        miRows.push([
          String(miId), sqlStr(`MI/${m.ym.replace('-', '/')}/${pad4(miId)}`),
          String(woId), sqlStr(woDate), String(rm.id),
          sqlNum(planMat), sqlNum(actMat), sqlNum(matCost), '4',
        ]);
        miId++;
      }
      woId++;
    }

    if (makeDo) {
      const isLateDelivery = (s + mIdx) % 7 === 0;
      const doDate = clampDate(
        isLateDelivery ? addDays(shipTarget, randInt(1, 4)) : addDays(soDate, randInt(2, 6)),
        MAX_DATE
      );
      const doNo = `DO/${m.ym.replace('-', '/')}/${pad4(doId)}`;
      let doTotal = 0;
      const doDetails = [];
      for (const sd of soDetails) {
        const delQty = (s + mIdx) % 11 === 0 ? Math.max(1, Math.round(sd.qty * 0.95)) : sd.qty;
        doTotal += delQty * sd.price - sd.disc;
        const curDodId = dodId++;
        doDetails.push({ curDodId, sd, delQty });
        doDetRows.push([
          String(curDodId), String(doId), String(sd.curSodId), String(sd.fg.id),
          sqlStr(sd.fg.name), sqlNum(delQty), sqlStr(sd.fg.unit), sqlNum(sd.price),
        ]);
      }

      doRows.push([
        String(doId), sqlStr(doNo), String(soId), sqlStr(doDate), sqlStr(doDate),
        sqlStr(doDate), String(cust.id), sqlStr('Gudang Finished Goods'),
        sqlStr(EXPEDITIONS[(s + mIdx) % EXPEDITIONS.length]),
        sqlNum(doTotal), makeSi ? '1' : '0', makeSi ? '1' : '0', makeSi ? '4' : '2',
      ]);

      if (makeSi) {
        const siDate = clampDate(addDays(doDate, randInt(0, 2)), MAX_DATE);
        const dueDate = addDays(siDate, 30);
        // Payment distribution: early months ~95% paid, Oct ~65% paid, Nov ~35% paid -> healthy Overdue & AR!
        let isPaid;
        if (mIdx <= 2) isPaid = s % 12 !== 0;
        else if (mIdx === 3) isPaid = s % 5 !== 0;
        else if (mIdx === 4) isPaid = s % 3 !== 0;
        else isPaid = s % 3 === 0;

        const paidAmt = isPaid ? doTotal : (s % 2 === 0 ? Math.round(doTotal * 0.3) : 0);
        const siNo = `SI/${m.ym.replace('-', '/')}/${pad4(siId)}`;

        siRows.push([
          String(siId), sqlStr(siNo), String(soId), String(doId), sqlStr(siDate), sqlStr(dueDate),
          String(cust.id), String(sls.id), sqlStr('Gudang Finished Goods'),
          sqlStr('IDR'), '1', sqlNum(doTotal), sqlNum(doTotal), sqlNum(paidAmt), '0',
          isPaid ? '1' : '0', isPaid ? '1' : '0', '4',
        ]);

        let totalHpp = 0;
        for (const dd of doDetails) {
          totalHpp += dd.delQty * dd.sd.fg.hpp;
          siDetRows.push([
            String(sidId++), String(siId), String(dd.curDodId), String(dd.sd.curSodId),
            String(dd.sd.fg.id), sqlStr(dd.sd.fg.name), sqlNum(dd.delQty),
            sqlStr(dd.sd.fg.unit), sqlNum(dd.sd.price), sqlNum(dd.sd.disc), sqlNum(dd.sd.fg.hpp),
          ]);
        }

        // Balanced GL Journal: AR vs Revenue + COGS vs Inventory
        const revAcc = cust.id <= 1007 ? '410101' : '410102';
        pushGl(siNo, siDate, '110201', cust.id, `Faktur Penjualan ${cust.name}`, doTotal, 0);
        pushGl(siNo, siDate, revAcc, cust.id, `Pendapatan Penjualan ${siNo}`, 0, doTotal);

        if (paidAmt > 0) {
          const payDate = clampDate(addDays(siDate, randInt(10, 28)), MAX_DATE);
          const payDoc = `CR/${m.ym.replace('-', '/')}/${pad4(siId)}`;
          pushGl(payDoc, payDate, '110102', cust.id, `Penerimaan Pelunasan ${siNo}`, paidAmt, 0);
          pushGl(payDoc, payDate, '110201', cust.id, `Pelunasan Piutang ${cust.name}`, 0, paidAmt);
        }

        // Sales Return (2 per month)
        if (s === 4 || s === 13) {
          const srDate = clampDate(addDays(siDate, 3), MAX_DATE);
          const firstDd = doDetails[0];
          const retQty = Math.max(2, Math.round(firstDd.delQty * 0.04));
          const retVal = retQty * firstDd.sd.price;
          const srNo = `SR/${m.ym.replace('-', '/')}/${pad4(srId)}`;
          srRows.push([
            String(srId), sqlStr(srNo), String(soId), sqlStr(srDate),
            String(cust.id), sqlStr('Gudang Finished Goods'), sqlNum(retVal), '4',
          ]);
          srDetRows.push([
            String(srdId++), String(srId), String(firstDd.sd.fg.id),
            sqlStr(firstDd.sd.fg.name), sqlNum(retQty), sqlStr(firstDd.sd.fg.unit),
            sqlNum(firstDd.sd.price),
          ]);
          pushGl(srNo, srDate, '410201', cust.id, `Retur Penjualan ${cust.name}`, retVal, 0);
          pushGl(srNo, srDate, '110201', cust.id, `Pengurangan Piutang Retur ${srNo}`, 0, retVal);
          srId++;
        }

        siId++;
      }
      doId++;
    }
    soId++;
  }

  // Monthly Overhead, Direct Labor, Opex, Interest, Tax & Depreciation Journals (Balanced!)
  const eom = `${m.ym}-${pad2(m.days)}`;
  const tkl = Math.round(285_000_000 * m.factor);
  const ovhListrik = Math.round(142_000_000 * m.factor);
  const ovhMaint = Math.round(48_000_000 * m.factor);
  const depProd = 96_500_000;
  const opexGaji = Math.round(215_000_000 * (0.98 + mIdx * 0.01));
  const opexKirim = Math.round(78_000_000 * m.factor);
  const depKantor = 38_500_000;
  const opexUmum = Math.round(64_000_000 * m.factor);
  const bunga = 32_000_000;
  const giro = 14_500_000;
  const pajak = Math.round(85_000_000 * m.factor);

  const jvProd = `JV-PROD-${m.ym}`;
  pushGl(jvProd, eom, '530101', null, `Biaya Tenaga Kerja Langsung ${m.ym}`, tkl, 0);
  pushGl(jvProd, eom, '540101', null, `Biaya Listrik & Utilitas Pabrik ${m.ym}`, ovhListrik, 0);
  pushGl(jvProd, eom, '540103', null, `Biaya Maintenance Mesin & Mold ${m.ym}`, ovhMaint, 0);
  pushGl(jvProd, eom, '110102', null, `Pembayaran Biaya Produksi ${m.ym}`, 0, tkl + ovhListrik + ovhMaint);

  const jvDep = `JV-DEP-${m.ym}`;
  pushGl(jvDep, eom, '540102', null, `Penyusutan Mesin & Mold ${m.ym}`, depProd, 0);
  pushGl(jvDep, eom, '610103', null, `Penyusutan Kendaraan & Kantor ${m.ym}`, depKantor, 0);
  pushGl(jvDep, eom, '120201', null, `Akumulasi Penyusutan Mesin & Mold ${m.ym}`, 0, depProd);
  pushGl(jvDep, eom, '120202', null, `Akumulasi Penyusutan Kendaraan & Kantor ${m.ym}`, 0, depKantor);

  const jvOpex = `JV-OPEX-${m.ym}`;
  pushGl(jvOpex, eom, '610101', null, `Beban Gaji Staf & Manajemen ${m.ym}`, opexGaji, 0);
  pushGl(jvOpex, eom, '610102', null, `Beban Pemasaran & Ekspedisi ${m.ym}`, opexKirim, 0);
  pushGl(jvOpex, eom, '610104', null, `Beban Umum & Administrasi ${m.ym}`, opexUmum, 0);
  pushGl(jvOpex, eom, '720101', null, `Beban Bunga Pinjaman Investasi ${m.ym}`, bunga, 0);
  pushGl(jvOpex, eom, '110102', null, `Pembayaran Beban Operasional & Bunga ${m.ym}`, 0, opexGaji + opexKirim + opexUmum + bunga);

  const jvFin = `JV-FIN-${m.ym}`;
  pushGl(jvFin, eom, '110103', null, `Jasa Giro & Bunga Bank ${m.ym}`, giro, 0);
  pushGl(jvFin, eom, '710101', null, `Pendapatan Jasa Giro ${m.ym}`, 0, giro);
  pushGl(jvFin, eom, '810101', null, `Taksiran PPh Badan Bulanan ${m.ym}`, pajak, 0);
  pushGl(jvFin, eom, '210201', null, `Hutang PPh Badan ${m.ym}`, 0, pajak);
});

// ============================================================================
// 5. EMIT PURCHASING, SALES, PRODUCTION, FIXED ASSETS, AND GL INSERTS
// ============================================================================
push(
  '-- ============================================================================',
  '-- BAGIAN 3: TRANSAKSI PURCHASING (m4_pr, m4_po, m4_grn, m4_ri, m4_prt, m4_vp)',
  '-- ============================================================================',
  ''
);
emitInsert('m4_pr', ['prid', 'prnotransaksi', 'prtgl', 'prtgldipakai', 'prtglapprove', 'pruraian', 'prgudang', 'prkurs', 'prtotaltransaksi', 'prstatuspo', 'prisclose', 'prstatus'], prRows);
emitInsert('m4_pr_detail', ['idprdetail', 'idpr', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga'], prDetRows);
emitInsert('m4_po', ['poid', 'ponotransaksi', 'poidpr', 'potgl', 'potgldipenuhi', 'potglapprove', 'posupplier', 'pogudang', 'pomatauang', 'pokurs', 'poasalbarangkategori', 'poasalbarang', 'pototal', 'pototaltransaksi', 'postatusgrn', 'postatusri', 'poisclose', 'postatus'], poRows);
emitInsert('m4_po_detail', ['idpodetail', 'idpo', 'idprdetail', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga', 'jmldiskon'], poDetRows);
emitInsert('m4_grn', ['grnid', 'grnnotransaksi', 'grnidpr', 'grnidpo', 'grntgl', 'grnsupplier', 'grngudang', 'grnkurs', 'grntotaltransaksi', 'grnstatusri', 'grnisclose', 'grnstatus'], grnRows);
emitInsert('m4_grn_detail', ['idgrndetail', 'idgrn', 'idprdetail', 'idpodetail', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga'], grnDetRows);
emitInsert('m4_ri', ['riid', 'rinotransaksi', 'rinoref', 'riidpr', 'riidpo', 'riidgrn', 'ritgl', 'ritgljatuhtempo', 'risupplier', 'rigudang', 'rimatauang', 'rikurs', 'riasalbarangkategori', 'riasalbarang', 'rihargatermasukpajak', 'ritotal', 'rijmldiskon', 'ritotalpajak1detail', 'ritotalpajak2detail', 'ritotaltransaksi', 'rijmlbayar', 'rijmluangmuka', 'ristatuslunas', 'riisclose', 'ristatus'], riRows);
emitInsert('m4_ri_detail', ['idridetail', 'idri', 'idprdetail', 'idpodetail', 'idgrndetail', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga', 'jmldiskon'], riDetRows);
emitInsert('m4_prt', ['prtid', 'prtnotransaksi', 'prttgl', 'prtsupplier', 'prtgudang', 'prtkurs', 'prttotaltransaksi', 'prtstatus'], prtRows);
emitInsert('m4_prt_detail', ['idprtdetail', 'idprt', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga'], prtDetRows);
emitInsert('m4_vp', ['vpid', 'vpnotransaksi', 'vptgl', 'vpsupplier', 'vpkurs', 'vpbayar', 'vptotaltransaksi', 'vpstatus'], vpRows);
emitInsert('m4_vp_detail', ['idvpdetail', 'idvp', 'idtransaksi', 'sumber', 'jmlbayar'], vpDetRows);

push(
  '-- ============================================================================',
  '-- BAGIAN 4: TRANSAKSI SALES (m5_so, m5_do, m5_si, m5_sr)',
  '-- ============================================================================',
  ''
);
emitInsert('m5_so', ['soid', 'sonotransaksi', 'sotgl', 'sotglkirim', 'sotglapprove', 'socustomer', 'sobagianpenjualan', 'sogudang', 'somatauang', 'sokurs', 'sototal', 'sototaltransaksi', 'sostatusdo', 'sostatussi', 'soisclose', 'sostatus'], soRows);
emitInsert('m5_so_detail', ['idsodetail', 'idso', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga', 'jmldiskon'], soDetRows);
emitInsert('m5_do', ['doid', 'donotransaksi', 'doidso', 'dotgl', 'dotglkirim', 'dotglapprove', 'docustomer', 'dogudang', 'doekspedisi', 'dototaltransaksi', 'dostatussi', 'doisclose', 'dostatus'], doRows);
emitInsert('m5_do_detail', ['iddodetail', 'iddo', 'idsodetail', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga'], doDetRows);
emitInsert('m5_si', ['siid', 'sinotransaksi', 'siidso', 'siiddo', 'sitgl', 'sitgljatuhtempo', 'sicustomer', 'sibagianpenjualan', 'sigudang', 'simatauang', 'sikurs', 'sitotal', 'sitotaltransaksi', 'sijmlbayar', 'sijmluangmuka', 'sistatuslunas', 'siisclose', 'sistatus'], siRows);
emitInsert('m5_si_detail', ['idsidetail', 'idsi', 'iddodetail', 'idsodetail', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga', 'jmldiskon', 'hpp'], siDetRows);
emitInsert('m5_sr', ['srid', 'srnotransaksi', 'sridso', 'srtgl', 'srcustomer', 'srgudang', 'srtotaltransaksi', 'srstatus'], srRows);
emitInsert('m5_sr_detail', ['idsrdetail', 'idsr', 'idbarang', 'namabarang', 'jml', 'satuan', 'harga'], srDetRows);

push(
  '-- ============================================================================',
  '-- BAGIAN 5: TRANSAKSI PRODUKSI (m6_wo, m6_wo_detail, m6_output, m6_material_issue)',
  '-- ============================================================================',
  ''
);
emitInsert('m6_wo', ['woid', 'wonotransaksi', 'woidso', 'wotgl', 'wotglselesai', 'idbarang', 'wojmltarget', 'wojmlhasil', 'wojmlreject', 'woisclose', 'wostatus'], woRows);
emitInsert('m6_wo_detail', ['idwodetail', 'idwo', 'idbarang', 'jmltarget', 'jmlhasil'], woDetRows);
emitInsert('m6_output', ['outid', 'outnotransaksi', 'outidwo', 'outtgl', 'idbarang', 'outjmlhasil', 'outjmlreject', 'outstatus'], outRows);
emitInsert('m6_material_issue', ['miid', 'minotransaksi', 'miidwo', 'mitgl', 'idbarang', 'mijmlrencana', 'mijmlpakai', 'mitotalbiaya', 'mistatus'], miRows);

// ============================================================================
// 6. FIXED ASSETS (m7_*)
// ============================================================================
push(
  '-- ============================================================================',
  '-- BAGIAN 6: ASET TETAP & PENYUSUTAN (m7_*)',
  '-- ============================================================================',
  ''
);
emitInsert('m7_asset_category', ['acid', 'ackode', 'acnama'], [
  ['1', sqlStr('MSN'), sqlStr('Mesin Produksi')],
  ['2', sqlStr('MLD'), sqlStr('Cetakan / Mold')],
  ['3', sqlStr('KND'), sqlStr('Kendaraan & Forklift')],
  ['4', sqlStr('KTR'), sqlStr('Peralatan IT & Kantor')],
  ['5', sqlStr('BGN'), sqlStr('Bangunan & Fasilitas')],
]);
emitInsert('m7_depreciation_category', ['dcid', 'dckode', 'dcnama'], [
  ['1', sqlStr('SL'), sqlStr('Garis Lurus (Straight Line)')],
]);

const ASSETS = [
  [1, 'FA-MSN-001', 'Mesin Injection Molding 450 Ton #01', 'MSN', 'Line Injection A', 'Produksi', 'INJ-450T-001', '2022-03-15', 1450000000, 96, 56, '120101', '120201', '540102', 0],
  [2, 'FA-MSN-002', 'Mesin Injection Molding 450 Ton #02', 'MSN', 'Line Injection A', 'Produksi', 'INJ-450T-002', '2022-06-10', 1480000000, 96, 53, '120101', '120201', '540102', 0],
  [3, 'FA-MSN-003', 'Mesin Injection Molding 650 Ton #03', 'MSN', 'Line Injection B', 'Produksi', 'INJ-650T-003', '2023-02-20', 2150000000, 96, 45, '120101', '120201', '540102', 0],
  [4, 'FA-MSN-004', 'Mesin Injection Molding 250 Ton #04', 'MSN', 'Line Injection C', 'Produksi', 'INJ-250T-004', '2024-01-12', 980000000, 96, 34, '120101', '120201', '540102', 0],
  [5, 'FA-MSN-005', 'Robot Picker Servo 3-Axis Unit #01', 'MSN', 'Line Injection A', 'Produksi', 'RBT-3AX-011', '2023-08-01', 360000000, 60, 39, '120101', '120201', '540102', 0],
  [6, 'FA-MSN-006', 'Chiller Water Cooling System 40 HP', 'MSN', 'Area Utility', 'Maintenance', 'CHL-40HP-02', '2022-09-18', 420000000, 60, 50, '120101', '120201', '540102', 0],
  [7, 'FA-MSN-007', 'Kompresor Screw Inverter 50 HP', 'MSN', 'Area Utility', 'Maintenance', 'CMP-50HP-01', '2023-04-05', 310000000, 60, 43, '120101', '120201', '540102', 0],
  [8, 'FA-MSN-008', 'Mesin CNC Milling 3-Axis Mold Shop', 'MSN', 'Workshop Tooling', 'Engineering', 'CNC-3AX-008', '2024-05-10', 1250000000, 96, 30, '120101', '120201', '540102', 0],
  [9, 'FA-MLD-001', 'Mold Bracket Head Lamp LH/RH 2-Cavity', 'MLD', 'Rak Mold A1', 'Engineering', 'MLD-HL-001', '2023-03-01', 680000000, 48, 44, '120102', '120201', '540102', 0],
  [10, 'FA-MLD-002', 'Mold Garnish FR Pillar LH/RH', 'MLD', 'Rak Mold A2', 'Engineering', 'MLD-GN-002', '2023-11-15', 590000000, 48, 36, '120102', '120201', '540102', 0],
  [11, 'FA-MLD-003', 'Mold Grille Radiator Lower 1-Cavity', 'MLD', 'Rak Mold B1', 'Engineering', 'MLD-GR-003', '2024-07-01', 920000000, 48, 28, '120102', '120201', '540102', 0],
  [12, 'FA-MLD-004', 'Mold Cover Mirror FR LH/RH 4-Cavity', 'MLD', 'Rak Mold B2', 'Engineering', 'MLD-CV-004', '2025-01-20', 760000000, 48, 22, '120102', '120201', '540102', 0],
  [13, 'FA-KND-001', 'Truk Wingbox Pengiriman 8 Ton #01', 'KND', 'Pool Logistik', 'Logistik', 'B 9012 KZA', '2022-05-12', 640000000, 60, 54, '120103', '120202', '610103', 0],
  [14, 'FA-KND-002', 'Truk Box CDD 4 Ton #02', 'KND', 'Pool Logistik', 'Logistik', 'B 9448 KZB', '2023-09-22', 460000000, 60, 38, '120103', '120202', '610103', 0],
  [15, 'FA-KND-003', 'Forklift Electric 2.5 Ton #01', 'KND', 'Gudang FG', 'Gudang', 'FLT-EL-001', '2024-02-14', 320000000, 60, 33, '120103', '120202', '610103', 0],
  [16, 'FA-KND-004', 'Kendaraan Operasional MPV Sales #01', 'KND', 'Parkir Kantor', 'Sales', 'B 2180 NPA', '2023-06-10', 285000000, 60, 41, '120103', '120202', '610103', 0],
  [17, 'FA-KTR-001', 'Server Rack ERP & Firewall Enterprise', 'KTR', 'Ruang Server IT', 'IT', 'SRV-ERP-01', '2023-01-10', 185000000, 48, 46, '120104', '120202', '610103', 0],
  [18, 'FA-KTR-002', 'Workstation CAD/CAM Engineering (5 Unit)', 'KTR', 'Kantor Engineering', 'Engineering', 'WS-CAD-05', '2024-04-01', 165000000, 48, 31, '120104', '120202', '610103', 0],
  [19, 'FA-KTR-003', 'Sistem CCTV & Access Control Pabrik', 'KTR', 'Area Pabrik', 'GA & Security', 'SEC-CCTV-24', '2022-01-15', 120000000, 48, 48, '120104', '120202', '610103', 0],
  [20, 'FA-BGN-001', 'Gedung Pabrik & Gudang Cikarang Blok C', 'BGN', 'Cikarang', 'Operasional', 'IMB-2020-882', '2020-07-01', 2850000000, 240, 76, '120104', '120202', '610103', 0],
  [21, 'FA-MSN-OLD', '[DISPOSED] Mesin Injection 120T Legacy', 'MSN', 'Scrap Yard', 'Produksi', 'INJ-120T-OLD', '2018-02-10', 480000000, 60, 60, '120101', '120201', '540102', 1],
];

const assetRows = [];
const assetDepRows = [];
for (const a of ASSETS) {
  const [aid, code, name, cat, loc, div, serial, dt, cost, lifeMo, depKe, coaA, coaAcc, coaExp, disposed] = a;
  const monthly = Math.round(cost / lifeMo);
  const accum = Math.min(cost, monthly * depKe);
  const nbv = disposed ? 0 : Math.max(0, cost - accum);
  assetRows.push([
    String(aid), sqlStr(code), sqlStr(name), sqlStr(cat), sqlStr('Pabrik Cikarang'),
    sqlStr(loc), sqlStr(div), sqlStr(serial), sqlStr('Aset dummy presentasi NARA AI'),
    sqlStr(dt), sqlStr(dt), 'NULL', '1', sqlStr('Unit'), sqlStr('IDR'),
    sqlNum(cost), sqlNum(cost), '0', String(lifeMo), sqlStr('SL'),
    sqlNum(monthly), String(depKe), sqlNum(accum), sqlNum(nbv),
    sqlStr(coaA), sqlStr(coaAcc), sqlStr(coaExp),
    String(disposed), disposed || depKe >= lifeMo ? '1' : '0', '0', '4',
  ]);
  if (!disposed) {
    // Record last 6 months depreciation rows
    MONTHS.forEach((m, idx) => {
      const ke = Math.max(1, depKe - (MONTHS.length - 1 - idx));
      if (ke <= lifeMo) {
        assetDepRows.push([String(aid), sqlStr(`${m.ym}-${pad2(m.days)}`), String(ke), sqlNum(monthly)]);
      }
    });
  }
}

emitInsert(
  'm7_asset',
  ['aid', 'akode', 'anama', 'akategori', 'acabang', 'alokasi', 'adivisi', 'anomor', 'acatatan', 'atglbeli', 'atglpakai', 'atglpensiun', 'ajml', 'asatuan', 'amatauang', 'aharga', 'ahargabeli', 'anilairesidu', 'aumurekonomis', 'ametode', 'abebanperbln', 'apenyusutanke', 'aakumulasibeban', 'anilaibuku', 'arekasset', 'arekakumdepresiasi', 'arekdepresiasi', 'adispose', 'aisclose', 'aintangible', 'astatus'],
  assetRows
);
emitInsert('m7_asset_depreciation', ['idaset', 'tglpenyusutan', 'penyusutanke', 'nilaipenyusutan'], assetDepRows);

// ============================================================================
// 7. GENERAL LEDGER (m2_accounting_period & m2_transaction_journal)
// ============================================================================
push(
  '-- ============================================================================',
  '-- BAGIAN 7: GENERAL LEDGER & PERIODE AKUNTANSI (m2_*)',
  '-- ============================================================================',
  ''
);
emitInsert(
  'm2_accounting_period',
  ['aptahun', 'apbulan', 'apstatus'],
  MONTHS.map((m) => ['2026', String(Number(m.ym.slice(5))), '1'])
);
emitInsert(
  'm2_transaction_journal',
  ['tnotransaksi', 'ttgl', 'tnorek', 'tkontak', 'turaian', 'tdebit', 'tkredit', 'tposting', 'tstatus'],
  glRows
);

push(
  'SET FOREIGN_KEY_CHECKS = 1;',
  '-- SELESAI: Database erp_nara_demo siap digunakan untuk demo/presentasi.',
  ''
);

fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
fs.writeFileSync(OUTPUT_PATH, lines.join('\n'), 'utf8');

console.log(`Generated ${OUTPUT_PATH}`);
console.log({
  items: ITEMS.length,
  stockRows: stockRows.length,
  contacts: contactRows.length,
  coa: COA_LIST.length,
  pr: prRows.length,
  po: poRows.length,
  grn: grnRows.length,
  ri: riRows.length,
  prt: prtRows.length,
  vp: vpRows.length,
  so: soRows.length,
  do: doRows.length,
  si: siRows.length,
  sr: srRows.length,
  wo: woRows.length,
  output: outRows.length,
  materialIssue: miRows.length,
  assets: assetRows.length,
  glJournals: glRows.length,
});
