/**
 * Conservative subset of git's ref-name rules. Also never starts a part with "-" (it would
 * read as an option to git) or ".". In a file of its own: the schemas using it load each other.
 */
export const BRANCH =
  /^(?![-./]|.*\/[-.]|.*\.lock$|.*\/$|.*\.\.|.*\/\/|.*@\{)[A-Za-z0-9._/-]{1,200}$/;
