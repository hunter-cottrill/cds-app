// Shared status union for both writeback ceremonies (M3's hand-rolled demo
// button and the CDS confirm-selections flow) — same getCapability ->
// requestPermission -> hasPermission -> update shape, same states.
export type WriteStatus =
  | "idle"
  | "checking_capability"
  | "not_available"
  | "requesting_permission"
  | "denied"
  | "updating"
  | "success"
  | "error";