import { supabaseConfig } from './storage.js';
import { HttpError } from './http.js';

/** Calls one of the SQL functions of the project (all of them need the shared secret). `setup` names the SQL file that creates the function. */
export async function rpc<T>(name: string, args: Record<string, unknown>, setup: string): Promise<T> {
  const config = supabaseConfig(); if (!config) throw new HttpError(503, 'Supabase is not configured.');
  let response: Response;
  try { response = await fetch(`${config.url}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: config.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_secret: config.secret, ...args }), signal: AbortSignal.timeout(25000) }); }
  catch { throw new HttpError(502, 'Supabase is unreachable. Check SUPABASE_URL and the network.'); }
  const data = await response.json().catch(() => null) as { message?: string } | T | null;
  if (!response.ok) {
    const message = String((data as { message?: string } | null)?.message || '');
    if (/Could not find the function|schema cache/.test(message)) throw new HttpError(503, `The database tables for this feature are missing. Run supabase/${setup} in the Supabase SQL Editor.`);
    if (/duplicate key/i.test(message)) throw new HttpError(409, 'This record already exists.');
    throw new HttpError(502, message || `Supabase request failed (${response.status}).`);
  }
  return data as T;
}
