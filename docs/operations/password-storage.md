# Password storage

How Ranch keeps passwords, and the one thing an operator has to know about it:
**do not roll the API back past the release that introduced argon2id.**

## What is stored

A password is stored as an argon2id hash (19 MiB of memory, 2 passes, 1 lane),
made in `api/src/slices/user/auth/domain/passwordHash.ts`. Accounts created
before that change carry a bcrypt hash. Such a hash is still checked the way it
always was, and is replaced by an argon2id one at the account's next
successful sign-in. There is no migration to run and nobody is asked to do
anything.

A password may be up to 1024 characters. All of it counts: bcrypt read the
first 72 bytes and dropped the rest, so two passwords that differed only after
that point used to be the same password. They no longer are.

## Rolling back

An image built before the change knows bcrypt only. If you roll the API back
to one, these accounts cannot sign in until the newer image is running again:

- every account that signed in on the newer image, the Owner included;
- every account created, or given a new password, on the newer image.

Nothing is lost: the hashes are intact, and the same passwords work again the
moment the newer image is back. No stored hash is ever turned back into
bcrypt, so there is no way to prepare an installation for such a rollback.

So the release that introduced argon2id is a floor. If a later release has to
be undone, roll back to a version at or above it, never below. To find out
whether an installation has crossed the floor, count the newer hashes:

```sql
SELECT count(*) FROM "User" WHERE password LIKE '$argon2id$%';
```

Zero means nobody has signed in since, and a rollback below the floor locks
nobody out.

## The image proves the hash

The hash is a native module, loaded when the API starts. `api/Dockerfile`
makes one hash and checks it while the image is built, so a build of the
module that does not load on the image fails the build instead of the pod.
