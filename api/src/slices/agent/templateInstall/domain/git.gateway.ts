import { IExtractedArchive } from './templateInstall.types';

export abstract class IGitGateway {
  // Clone a remote git repository into a temp directory and return the
  // same `IExtractedArchive` shape that `extractZip` returns. Caller must
  // invoke `cleanup` regardless of success.
  //
  // The address is held to the outside-address rule before anything is
  // started (RANCH-79): https, no credentials, a public host or one the
  // Owner listed; no `file://`, no shell-meta strings. ssh only in a run
  // from source.
  abstract clone(url: string, ref?: string): Promise<IExtractedArchive>;
}
