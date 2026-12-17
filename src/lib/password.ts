/** bcrypt cost used for every stored password hash (registration, password change, seed). */
export const BCRYPT_COST = 12;

/**
 * A valid bcrypt hash (cost {@link BCRYPT_COST}) of a random string that was
 * discarded, so no password matches it. Login compares against it when there
 * is no usable account, making the response take as long as a real check and
 * hiding whether an email is registered.
 */
export const DUMMY_PASSWORD_HASH =
  "$2a$12$6SHTqYjNaMSRkNxlOoNkge8JpDlLYqPUsgTwPAiLvla2SZZMIQ8lG";
