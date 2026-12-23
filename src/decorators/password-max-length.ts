// Shared by the DTOs' MaxLength and by the password rules, which must limit their
// own input: class-validator runs every rule, also after MaxLength has failed.
// MaxLength counts an emoji as one character and the rules count UTF-16 units, so
// they skip a password that only fits because of its emoji. That is acceptable:
// it is over 128 units long.
export const PASSWORD_MAX_LENGTH = 128;
