/** Another request replaced the password after this one read it. */
export class PasswordChangedException extends Error {
  constructor() {
    super('The password was changed in the meantime');
    this.name = PasswordChangedException.name;
  }
}
