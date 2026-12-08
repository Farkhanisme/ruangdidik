-- 0001: ekstensi dasar (lihat docs/03-DATABASE.md §1).
create extension if not exists pgcrypto;
create extension if not exists citext;
create extension if not exists pg_trgm;

-- pgvector sengaja belum: image postgres:16 tidak membawanya.
-- Tambahkan bersama migrasi embedding saat P2 (face recognition) memakai image pgvector/pgvector:pg16.
