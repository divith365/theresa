export const NEW_PIN_LENGTH = 6;

export function isNewPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^[0-9]{6}$/.test(pin);
}

export function isExistingPin(pin: unknown): pin is string {
  return isNewPin(pin) || (typeof pin === 'string' && /^[0-9]{4}$/.test(pin));
}
