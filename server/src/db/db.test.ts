/**
 * Postgres connection options: sslmode in DATABASE_URL must not override the
 * TLS settings we pass to pg (pg merges the parsed URL over its options).
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { postgresOptions } from '.';

// What pg itself makes of the options (the URL wins over explicit options).
const ConnectionParameters = createRequire(import.meta.url)('pg/lib/connection-parameters') as new (config: object) => {
  ssl: unknown;
  host: string;
  database: string;
  user: string;
  password: string;
  port: number;
};
const effective = (url: string) => new ConnectionParameters(postgresOptions(url));

describe('postgresOptions', () => {
  it('turns sslmode=require into TLS without certificate verification', () => {
    const opts = postgresOptions('postgres://user:p%40ss@db.example.com:5432/gir?sslmode=require');
    expect(opts.connectionString).not.toMatch(/sslmode/);
    const params = effective('postgres://user:p%40ss@db.example.com:5432/gir?sslmode=require');
    expect(params.ssl).toEqual({ rejectUnauthorized: false });
    expect(params).toMatchObject({ host: 'db.example.com', port: 5432, database: 'gir', user: 'user', password: 'p@ss' });
  });

  it('honours disable, no-verify and verify-full, and leaves URLs without sslmode alone', () => {
    expect(effective('postgres://u:p@h/db?sslmode=disable').ssl).toBe(false);
    expect(effective('postgres://u:p@h/db?sslmode=no-verify').ssl).toEqual({ rejectUnauthorized: false });
    expect(effective('postgres://u:p@h/db?sslmode=verify-full').ssl).toEqual({ rejectUnauthorized: true });
    expect(postgresOptions('postgres://u:p@h:5432/db')).toEqual({ connectionString: 'postgres://u:p@h:5432/db', ssl: undefined });
    expect(effective('postgres://u:p@h/db?application_name=gir&sslmode=require').ssl).toEqual({ rejectUnauthorized: false });
  });
});
