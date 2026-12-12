-- Restore authenticated access to existing private-schema room listing.
-- The OAuth handoff table remains inaccessible directly; its SECURITY DEFINER
-- RPC functions are the only interface to that table.
grant usage on schema private to authenticated;
