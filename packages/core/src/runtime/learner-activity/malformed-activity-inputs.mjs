export function ensureMalformedActivity(actions, input) {
  return actions.ensureActivity(input);
}

export function setMalformedActivityData(actions, blockId, data) {
  return actions.setData(blockId, data);
}
