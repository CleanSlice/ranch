import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import * as net from 'net';
import { spawn } from 'child_process';
import {
  OutsideAddressReasons,
  OutsideAddressRefused,
  OutsideAddressService,
  outsideAddressRefusal,
} from '#/setup/outsideAddress';
import { REMOTE_ANSWER_CHARS, quotedRemoteText } from '#/setup/remoteText';
import { IGitGateway } from '../domain/git.gateway';
import { IExtractedArchive } from '../domain/templateInstall.types';

const CLONE_TIMEOUT_MS = 60_000; // 1 minute — git clone of a small repo
/** How much of what git printed is kept: the end, where it says why. */
const STDERR_KEPT_CHARS = 16 * 1024;
// What git may write to its output before the run is stopped: far more than
// the file list of a template repository.
const STDOUT_KEPT_CHARS = 16 * 1024 * 1024;
// A repository address is one an Owner or an Admin typed, and `git` opens
// the connection, not this API (RANCH-79, K7). So it is held to the
// outside-address rule before the child process starts (https, no
// credentials, every resolved address public, or a host the Owner listed),
// and git is then told three things: to connect to the addresses that were
// checked and resolve nothing again (`http.curloptResolve`), to follow no
// redirect (`http.followRedirects=false`), and to speak the one transport
// that was checked (`protocol.allow=never` plus that one), whatever the
// host's own git configuration rewrites.
//
// ssh needs keys on the host and is not a web address: a released build
// refuses it. A run from source keeps it, with the developer's own keys.
const SSH_PATTERN = /^(git@|ssh:\/\/)/;
// The first git whose `http.curloptResolve` exists. An older one ignores
// the setting silently and would resolve the name again by itself.
const PIN_MIN_GIT: readonly [number, number] = [2, 37];
// The address is checked by one parser (the rule's, WHATWG) and would be
// read again by two more (git's and curl's), which do not agree with it on
// a backslash, a space, a control character, a second «@» or a percent sign
// in the host. So git is never given the string the person typed: it gets
// the address rebuilt from the parts that were checked, and an address whose
// host part is not written the way the rebuilt one is, is refused.
//
// ssh has no checked parts to rebuild from (a run from source only), so it
// is accepted in two plain shapes and nothing else.
const SCP_FORM = /^git@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9._~/-]+$/;
const SSH_FORM =
  /^ssh:\/\/(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?\/[A-Za-z0-9._~/-]+$/;
const AUTHORITY = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/;
const NOT_PLAIN =
  'The host part of this address is not written in its plain form, so the ' +
  'parts of this system could read it as different hosts. Give it as ' +
  '«https://host/path»: a plain host name or address, a port only if it ' +
  'is not the usual one, and no «@», percent sign, backslash or space.';
const SSH_NOT_PLAIN =
  'An ssh address is accepted only in its plain form: «git@host:path» or ' +
  '«ssh://user@host:port/path», with letters, digits, dots and hyphens.';
/** How a repository the rule refuses is reported to who named it. */
export const REPOSITORY_REFUSED_PREFIX = 'This repository cannot be cloned. ';
// Reject URLs that contain shell-meta or look like local file refs.
const URL_BLOCKLIST = /[`$;&|<>]|^file:\/\/|^\.\.?\//;
// Refs may be branches, tags, or short SHAs — reject anything else.
const REF_PATTERN = /^[A-Za-z0-9._/-]{1,100}$/;

/**
 * git runs with the settings this file hands it and no others (RANCH-79).
 *
 * The host's own git settings are not this rule's to trust: a proxy or an
 * address rewrite kept there sends the clone somewhere the check never saw,
 * and a content filter registered there (git-lfs registers one for every
 * user) is started by the checkout with a repository's own files as its
 * settings. So the global and the system files are not read. `/dev/null`
 * is what git itself documents for that, on Windows too.
 */
const OWN_SETTINGS_ONLY = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  // Said twice, for a git-lfs that is reached some other way: it then
  // leaves its pointer files as they are and calls nothing.
  GIT_LFS_SKIP_SMUDGE: '1',
} as const;

/**
 * The large-file filter, switched off by name for this one command. A
 * repository picks its filter in `.gitattributes` and names the server in
 * `.lfsconfig`, both its own files, and that server is called by a client
 * that none of the address settings bind. A template is read as the text
 * git stores; a pointer file stays a pointer file.
 */
const NO_CONTENT_FILTERS = [
  'filter.lfs.smudge=',
  'filter.lfs.process=',
  'filter.lfs.clean=',
  'filter.lfs.required=false',
] as const;

@Injectable()
export class GitGateway extends IGitGateway {
  private readonly logger = new Logger(GitGateway.name);
  private gitVersion: Promise<[number, number] | null> | null = null;

  constructor(private readonly outside: OutsideAddressService) {
    super();
  }

  async clone(url: string, ref?: string): Promise<IExtractedArchive> {
    this.validate(url, ref);
    // What git is given: never the string that was typed.
    const { settings, address } = await this.transportFor(url);

    const id = crypto.randomBytes(8).toString('hex');
    const rootDir = path.join(os.tmpdir(), `ranch-template-git-${id}`);
    await fs.mkdir(rootDir, { recursive: true });

    const cleanup = async (): Promise<void> => {
      await fs.rm(rootDir, { recursive: true, force: true }).catch(() => {});
    };

    try {
      const args = [
        ...settings.flatMap((setting) => ['-c', setting]),
        // A repository can carry links; a zip cannot. Checked out as plain
        // files holding the link's text, they point nowhere, so nothing in
        // the tree an install reads leads outside it (RANCH-79). Before the
        // command, so it holds for the checkout as well. `dropLinks` then
        // removes those files.
        '-c',
        'core.symlinks=false',
        ...NO_CONTENT_FILTERS.flatMap((setting) => ['-c', setting]),
        'clone',
        '--depth',
        '1',
        '--single-branch',
        ...(ref ? ['--branch', ref] : []),
        // Nothing after this is read as an option.
        '--',
        address,
        rootDir,
      ];
      await this.runGit(args, 'git clone');
      await this.dropLinks(rootDir);
      // Drop the `.git` directory — it's noise for our pipeline and would be
      // included in the file walker downstream.
      await fs.rm(path.join(rootDir, '.git'), {
        recursive: true,
        force: true,
      });
    } catch (err) {
      await cleanup();
      throw err;
    }

    return { rootDir, cleanup };
  }

  /**
   * Removes what the repository keeps as links. With `core.symlinks=false`
   * a link is checked out as a small file whose content is the path it
   * pointed at; left in place, that would be installed as a file of the
   * template and copied into its agents. A link is not followed and not
   * installed: the walk never saw one before either (it reads plain files),
   * so this keeps what an install takes from a repository as it was.
   * Asked of the index while `.git` is still there: mode 120000 is a link.
   */
  private async dropLinks(rootDir: string): Promise<void> {
    const listed = await this.runGit(
      ['-C', rootDir, 'ls-files', '-s', '-z'],
      'git ls-files',
    );
    const inside = path.resolve(rootDir) + path.sep;
    let dropped = 0;
    for (const entry of (listed ?? '').split('\0')) {
      if (!entry.startsWith('120000 ')) continue;
      const tab = entry.indexOf('\t');
      if (tab < 0) continue;
      const target = path.resolve(rootDir, entry.slice(tab + 1));
      if (!target.startsWith(inside)) continue;
      await fs.rm(target, { force: true });
      dropped += 1;
    }
    if (dropped > 0) {
      this.logger.warn(
        `${dropped} link${dropped === 1 ? '' : 's'} in the repository ` +
          'left out of the install: a link is not followed.',
      );
    }
  }

  private validate(url: string, ref?: string): void {
    if (typeof url !== 'string' || url.length === 0) {
      throw new BadRequestException('gitUrl is required');
    }
    if (url.length > 1000) {
      throw new BadRequestException('gitUrl too long');
    }
    if (URL_BLOCKLIST.test(url)) {
      throw new BadRequestException('gitUrl contains forbidden characters');
    }
    if (hasUnreadableCharacter(url)) throw notPlain(NOT_PLAIN);
    if (ref !== undefined && !REF_PATTERN.test(ref)) {
      throw new BadRequestException(
        'gitRef must be alphanumeric with ./- (branch, tag, or short SHA)',
      );
    }
  }

  /**
   * The address under the rule, and the git settings that hold the clone to
   * what was checked. Throws the 400 of a refused address.
   */
  private async transportFor(
    url: string,
  ): Promise<{ settings: string[]; address: string }> {
    if (SSH_PATTERN.test(url) && this.outside.runFromSource()) {
      if (!SCP_FORM.test(url) && !SSH_FORM.test(url)) {
        throw notPlain(SSH_NOT_PLAIN);
      }
      return {
        settings: ['protocol.allow=never', 'protocol.ssh.allow=always'],
        address: url,
      };
    }
    let resolved: Awaited<ReturnType<OutsideAddressService['resolveCallable']>>;
    try {
      resolved = await this.outside.resolveCallable(url);
    } catch (e) {
      if (e instanceof OutsideAddressRefused) {
        throw outsideAddressRefusal(e, REPOSITORY_REFUSED_PREFIX);
      }
      throw e;
    }
    const scheme = resolved.url.protocol === 'https:' ? 'https' : 'http';
    const usualPort = scheme === 'https' ? '443' : '80';
    // The host as it was checked: lower-case, no trailing dot, an address
    // in its one canonical spelling.
    const host =
      net.isIP(resolved.host) === 6 ? `[${resolved.host}]` : resolved.host;
    const authority = resolved.url.port ? `${host}:${resolved.url.port}` : host;
    const typed = AUTHORITY.exec(url)?.[1].toLowerCase();
    if (
      typed !== authority &&
      !(resolved.url.port === '' && typed === `${host}:${usualPort}`)
    ) {
      throw notPlain(NOT_PLAIN);
    }
    const address = `${scheme}://${authority}${resolved.url.pathname}${resolved.url.search}`;
    const settings = [
      'protocol.allow=never',
      `protocol.${scheme}.allow=always`,
      'http.followRedirects=false',
    ];
    if (net.isIP(resolved.host) === 0) {
      await this.assertPinnable();
      const port = resolved.url.port || usualPort;
      const addresses = resolved.addresses
        .map((a) => (a.family === 6 ? `[${a.address}]` : a.address))
        .join(',');
      settings.push(
        `http.curloptResolve=${resolved.host}:${port}:${addresses}`,
      );
    }
    return { settings, address };
  }

  /**
   * A name can be tied to its checked address only by git 2.37 or newer.
   * An installation that cloned with an older git before this rule has to
   * update it, or upload its templates as a zip.
   */
  private async assertPinnable(): Promise<void> {
    this.gitVersion ??= this.readGitVersion();
    let version: [number, number] | null;
    try {
      version = await this.gitVersion;
    } catch (e) {
      this.gitVersion = null;
      throw e;
    }
    const [major, minor] = PIN_MIN_GIT;
    if (
      !version ||
      version[0] < major ||
      (version[0] === major && version[1] < minor)
    ) {
      throw new BadRequestException(
        `${REPOSITORY_REFUSED_PREFIX}git on the API host is older than ${major}.${minor}, or its version could not be read, so the clone cannot be held to the address that was checked. Update git, or upload the template as a zip.`,
      );
    }
  }

  private async readGitVersion(): Promise<[number, number] | null> {
    const out = await this.runGit(['--version'], 'git --version');
    const match = /git version (\d+)\.(\d+)/.exec(out);
    return match ? [Number(match[1]), Number(match[2])] : null;
  }

  // Spawn git as an argv array (no shell), so URL/ref values cannot inject
  // shell commands even if validation slips. Times out hard at CLONE_TIMEOUT_MS.
  // Resolves with what git wrote to its output.
  private runGit(args: string[], what: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const child = spawn('git', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0', // never prompt for credentials
          GIT_ASKPASS: 'echo',
          ...OWN_SETTINGS_ONLY,
        },
      });
      let stderr = '';
      let stdout = '';
      child.stderr.on('data', (d: Buffer) => {
        // The end is where git says why it stopped; a server can print
        // as much as it likes before that.
        stderr = (stderr + d.toString('utf8')).slice(-STDERR_KEPT_CHARS);
      });
      let tooMuch = false;
      child.stdout.on('data', (d: Buffer) => {
        if (tooMuch) return;
        stdout += d.toString('utf8');
        // What is read here is a version line or the list of a repository's
        // files, and the list is used whole or not at all: cut short, it
        // would leave links in place.
        if (stdout.length > STDOUT_KEPT_CHARS) {
          tooMuch = true;
          child.kill('SIGKILL');
        }
      });

      const timeoutHandle = setTimeout(() => {
        child.kill('SIGKILL');
        reject(
          new BadRequestException(
            `${what} timed out after ${CLONE_TIMEOUT_MS}ms`,
          ),
        );
      }, CLONE_TIMEOUT_MS);

      child.on('error', (err) => {
        clearTimeout(timeoutHandle);
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          reject(
            new BadRequestException(
              'git binary not found on the api host — install git or use zip upload instead',
            ),
          );
          return;
        }
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timeoutHandle);
        if (tooMuch) {
          reject(
            new BadRequestException(
              `${what} answered more than an install reads`,
            ),
          );
          return;
        }
        if (code === 0) {
          resolve(stdout);
          return;
        }
        const said = quotedRemoteText(gitOwnLine(stderr), REMOTE_ANSWER_CHARS);
        reject(
          new BadRequestException(
            `${what} failed (exit ${code})` +
              (said ? `. git said: ${said}` : '.'),
          ),
        );
      });
    });
  }
}

/** A backslash, a space, a control character: no two parsers agree on one. */
function hasUnreadableCharacter(url: string): boolean {
  for (let i = 0; i < url.length; i++) {
    const code = url.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

/**
 * The line in which git itself says why it stopped: its last `fatal:`, or
 * failing that its last `error:`. Everything else it printed is left out of
 * a message: the lines marked `remote:` are written by the server, and the
 * first line names a temporary directory of this host. Such a line can
 * still quote the server (`fatal: remote error: …`), so the caller quotes
 * and cuts it like any other answer from outside.
 */
function gitOwnLine(stderr: string): string {
  const lines = stderr
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const last = (mark: string): string =>
    [...lines].reverse().find((line) => line.startsWith(mark)) ?? '';
  return last('fatal:') || last('error:');
}

/** The 400 of an address that is not written in its plain form. */
function notPlain(sentence: string): BadRequestException {
  return outsideAddressRefusal(
    new OutsideAddressRefused(OutsideAddressReasons.Scheme, sentence),
    REPOSITORY_REFUSED_PREFIX,
  );
}
