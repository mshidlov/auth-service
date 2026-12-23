## Custom Password Hashing and Verification

### AuthOptions Interface

The `AuthOptions` interface is a part of the `AuthUtils` class in our application. It provides a structured way to specify the options for password hashing and verification.

#### Properties

The `AuthOptions` interface includes the following properties:

- `saltLength`: This is a number that specifies the length of the salt that is generated for password hashing. A salt is a random string that is added to the password before hashing to prevent rainbow table attacks.

- `hashLength`: This is a number that specifies the length of the hashed password.

- `iterations`: This is a number that specifies the number of iterations to be used in the password hashing algorithm. More iterations increase the time required to hash and verify passwords, which can provide additional security.

- `bcryptCost`: The bcrypt cost factor (log2 of the rounds). Only used with 'bcrypt'.

- `digest`: This is a string that specifies the digest algorithm to be used in the password hashing algorithm. It can be 'sha1', 'sha256', or 'sha512'.

- `algorithm`: This is a string that specifies the password hashing algorithm to be used. It can be 'pbkdf2', 'bcrypt', or 'argon2'.

- `pepper`: This is a string that specifies the pepper to be added to the password before hashing. A pepper is similar to a salt, but it is application-wide and kept secret. The service reads it from the `PASSWORD_PEPPER` environment variable; empty means no pepper.

#### Usage

Here's an example of how to use the `AuthOptions` interface:

```typescript
const options: AuthOptions = {
    saltLength: 64,
    hashLength: 64,
    iterations: 210000,
    bcryptCost: 12,
    digest: 'sha512',
    algorithm: 'pbkdf2',
    pepper: 's3cr3tP3pp3r'
};

const authUtils = new AuthUtils(options);
```


#### Defaults and upgrades

`createAuthOptions` (`src/auth/auth-options.factory.ts`) holds the values the service runs with: PBKDF2-HMAC-SHA512 with 210,000 iterations.

Each `password` row stores the iterations and the pepper version it was hashed with, so existing rows keep working when the settings get stronger. The next successful login replaces an outdated hash. Accounts that never log in again keep their old hash; expire those passwords if that matters to you.

Setting `PASSWORD_PEPPER` applies to new and upgraded hashes. Do not change or remove it afterwards: passwords hashed with it can no longer be checked and those users would need a new password. Every running instance needs the same value.

#### Security
The `AuthOptions` interface and the `AuthUtils` class provide basic functionality for password hashing and verification. However, always make sure to keep up with the latest security practices and consider using established libraries for handling password storage. The security of your system also depends on factors like the security of the stored hashed passwords (they should be stored securely to prevent unauthorized access), the strength of the user passwords (users should be encouraged to use strong passwords), and the security of the system as a whole.
