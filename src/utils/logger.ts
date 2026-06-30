/**
 * Centralized logger writing to a dedicated VS Code Output Channel
 * ("JavaDoc Pro"), visible to users via View > Output. Keeping all
 * extension logging behind this module avoids ad-hoc console.log calls
 * that are invisible in the packaged extension host.
 */

import * as vscode from 'vscode';

export enum LogLevel {
  Debug = 0,
  Info = 1,
  Warn = 2,
  Error = 3
}

class Logger {
  private channel: vscode.OutputChannel | undefined;
  private level: LogLevel = LogLevel.Info;

  /** Must be called once during activation before any log call. */
  public initialize(channel: vscode.OutputChannel): void {
    this.channel = channel;
  }

  public setLevel(level: LogLevel): void {
    this.level = level;
  }

  public debug(message: string, ...meta: unknown[]): void {
    this.write(LogLevel.Debug, message, meta);
  }

  public info(message: string, ...meta: unknown[]): void {
    this.write(LogLevel.Info, message, meta);
  }

  public warn(message: string, ...meta: unknown[]): void {
    this.write(LogLevel.Warn, message, meta);
  }

  public error(message: string, error?: unknown): void {
    const errorDetail = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error ?? '');
    this.write(LogLevel.Error, `${message}${error ? ` :: ${errorDetail}` : ''}`, []);
  }

  /** Reveals the output channel panel, e.g. after a failure the user should investigate. */
  public show(): void {
    this.channel?.show(true);
  }

  private write(level: LogLevel, message: string, meta: unknown[]): void {
    if (level < this.level || !this.channel) {
      return;
    }
    const timestamp = new Date().toISOString();
    const levelLabel = LogLevel[level].toUpperCase().padEnd(5, ' ');
    const metaSuffix = meta.length > 0 ? ` ${meta.map((m) => safeStringify(m)).join(' ')}` : '';
    this.channel.appendLine(`[${timestamp}] [${levelLabel}] ${message}${metaSuffix}`);
  }
}

function safeStringify(value: unknown): string {
  try {
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Module-level singleton; the extension has exactly one logical log stream. */
export const logger = new Logger();
