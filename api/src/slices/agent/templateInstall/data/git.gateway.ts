import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import * as net from 'net';
import { spawn } from 'child_process';
import {
  OutsideAddressRefused,
  OutsideAddressService,
  outsideAddressRefusal,
} from '#/setup/outsideAddress';
import { IGitGateway } from '../domain/git.gateway';
import { IExtractedArchive } from '../domain/templateInstall.types';

const CLONE_TIMEOUT_MS = 60_000; // 1 minute — git clone of a small repo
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
/** How a repository the rule refuses is reported to who named it. */
export const REPOSITORY_REFUSED_PREFIX = 'This repository cannot be cloned. ';
// Reject URLs that contain shell-meta or look like local file refs.
const URL_BLOCKLIST = /[`$;&|<>]|^file:\/\/|^\.\.?\//;
// Refs may be branches, tags, or short SHAs — reject anything else.
const REF_PATTERN = /^[A-Za-z0-9._/-]{1,100}$/;

@Injectable()
export class GitGateway extends IGitGateway {
  private readonly logger = new Logger(GitGateway.name);
  private gitVersion: Promise<[number, number] | null> | null = null;

  constructor(private readonly outside: OutsideAddressService) {
    super();
  }

  async clone(url: string, ref?: string): Promise<IExtractedArchive> {
    this.validate(url, ref);
    const settings = await this.transportFor(url);

    const id = crypto.randomBytes(8).toString('hex');
    const rootDir = path.join(os.tmpdir(), `ranch-template-git-${id}`);
    await fs.mkdir(rootDir, { recursive: true });

    const cleanup = async (): Promise<void> => {
      await fs.rm(rootDir, { recursive: true, force: true }).catch(() => {});
    };

    try {
      const args = [
        ...settings.flatMap((setting) => ['-c', setting]),
        'clone',
        '--depth',
        '1',
        '--single-branch',
        ...(ref ? ['--branch', ref] : []),
        url,
        rootDir,
      ];
      await this.runGit(args, 'git clone');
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
  private async transportFor(url: string): Promise<string[]> {
    if (SSH_PATTERN.test(url) && this.outside.runFromSource()) {
      return ['protocol.allow=never', 'protocol.ssh.allow=always'];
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
    const settings = [
      'protocol.allow=never',
      `protocol.${scheme}.allow=always`,
      'http.followRedirects=false',
    ];
    if (net.isIP(resolved.host) === 0) {
      await this.assertPinnable();
      const port = resolved.url.port || (scheme === 'https' ? '443' : '80');
      const addresses = resolved.addresses
        .map((a) => (a.family === 6 ? `[${a.address}]` : a.address))
        .join(',');
      settings.push(
        `http.curloptResolve=${resolved.host}:${port}:${addresses}`,
      );
    }
    return settings;
  }

  /** A name can be tied to its checked address only by git 2.37 or newer. */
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
  private runGit(args: string[], what: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const child = spawn('git', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0', // never prompt for credentials
          GIT_ASKPASS: 'echo',
        },
      });
      let stderr = '';
      let stdout = '';
      child.stderr.on('data', (d: Buffer) => {
        stderr += d.toString('utf8');
      });
      child.stdout.on('data', (d: Buffer) => {
        if (stdout.length < 4096) stdout += d.toString('utf8');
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
        if (code === 0) {
          resolve(stdout);
          return;
        }
        const trimmed = stderr.trim().slice(0, 500);
        reject(
          new BadRequestException(
            `${what} failed (exit ${code}): ${trimmed || 'unknown error'}`,
          ),
        );
      });
    });
  }
}
