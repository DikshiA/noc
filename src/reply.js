import { HANDOVER_REF } from './config.js';
// Output contract: EVERY JSON document carries top-level handover_ref.
export const reply = (data = {}) => ({ handover_ref: HANDOVER_REF, ...data });
