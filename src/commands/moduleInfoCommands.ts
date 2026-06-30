/**
 * Commands for generating `package-info.java` and `module-info.java` files —
 * package- and module-level JavaDoc that Java has no other syntactic home for
 * (you can't put a doc comment directly above a `package` statement in a
 * regular .java file and have javadoc pick it up reliably; the dedicated
 * `package-info.java` file is the canonical mechanism).
 */
import * as vscode from 'vscode';
import * as path from 'path';
import { parseDocument } from '../services/workspaceScanner';
import { getMavenProjectInfo } from '../services/mavenService';
import { resolveAuthor } from '../services/authorService';
import { readConfig } from '../config/configuration';

/** Heuristically describes a package's purpose from its name and the Spring roles found within it. */
function describePackagePurpose(packageName: string, springRoleHints: Set<string>): string {
  const lastSegment = packageName.split('.').pop() ?? packageName;
  const segmentLabels: Record<string, string> = {
    controller: 'REST and MVC controllers handling incoming HTTP requests',
    controllers: 'REST and MVC controllers handling incoming HTTP requests',
    service: 'business logic and application services',
    services: 'business logic and application services',
    repository: 'data access repositories',
    repositories: 'data access repositories',
    entity: 'JPA entity classes mapped to persistent storage',
    entities: 'JPA entity classes mapped to persistent storage',
    model: 'domain model and data transfer classes',
    models: 'domain model and data transfer classes',
    dto: 'data transfer objects used at API boundaries',
    config: 'application configuration and bean definitions',
    configuration: 'application configuration and bean definitions',
    util: 'shared utility classes',
    utils: 'shared utility classes',
    exception: 'custom exception types',
    exceptions: 'custom exception types'
  };

  if (segmentLabels[lastSegment.toLowerCase()]) {
    return `Provides ${segmentLabels[lastSegment.toLowerCase()]}.`;
  }
  if (springRoleHints.size > 0) {
    return `Provides ${[...springRoleHints].join(', ')} components for the application.`;
  }
  return `Provides classes related to ${lastSegment}.`;
}

/** Registers `javadocPro.generatePackageInfo`. */
function registerGeneratePackageInfo(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generatePackageInfo', async (folderUri?: vscode.Uri) => {
    let targetFolder = folderUri;
    if (!targetFolder) {
      const active = vscode.window.activeTextEditor?.document.uri;
      targetFolder = active ? vscode.Uri.file(path.dirname(active.fsPath)) : undefined;
    }
    if (!targetFolder) {
      void vscode.window.showWarningMessage('JavaDoc Pro: right-click a package folder, or open a Java file, to generate package-info.java.');
      return;
    }

    const existingUri = vscode.Uri.file(path.join(targetFolder.fsPath, 'package-info.java'));
    try {
      await vscode.workspace.fs.stat(existingUri);
      const overwrite = await vscode.window.showWarningMessage('package-info.java already exists. Overwrite?', 'Overwrite', 'Cancel');
      if (overwrite !== 'Overwrite') {
        return;
      }
    } catch {
      // doesn't exist yet — proceed
    }

    const javaFiles = await vscode.workspace.findFiles(new vscode.RelativePattern(targetFolder.fsPath, '*.java'));
    let packageName: string | null = null;
    const springRoles = new Set<string>();

    for (const fileUri of javaFiles) {
      try {
        const bytes = await vscode.workspace.fs.readFile(fileUri);
        const document = await vscode.workspace.openTextDocument(fileUri);
        void bytes;
        const unit = parseDocument(document);
        if (unit.packageName) {
          packageName = unit.packageName;
        }
        for (const type of unit.types) {
          if (type.springRole !== 'none') {
            springRoles.add(type.springRole);
          }
        }
      } catch {
        // skip unreadable files
      }
    }

    if (!packageName) {
      packageName = path.basename(targetFolder.fsPath);
    }

    const config = readConfig(targetFolder);
    const author = config.includeAuthorTag ? await resolveAuthor(config.authorName, config.useGitConfigForAuthor, vscode.workspace.getWorkspaceFolder(targetFolder)) : '';
    const projectInfo = await getMavenProjectInfo();

    const description = describePackagePurpose(packageName, springRoles);
    const lines: string[] = ['/**', ` * ${description}`];
    if (author) {
      lines.push(' *', ` * @author ${author}`);
    }
    if (config.includeSinceTag && projectInfo.version) {
      lines.push(` * @since ${projectInfo.version}`);
    }
    lines.push(' */', `package ${packageName};`, '');

    const content = lines.join('\n');
    await vscode.workspace.fs.writeFile(existingUri, Buffer.from(content, 'utf8'));
    const document = await vscode.workspace.openTextDocument(existingUri);
    await vscode.window.showTextDocument(document);
  });
}

/** Registers `javadocPro.generateModuleInfo`. */
function registerGenerateModuleInfo(): vscode.Disposable {
  return vscode.commands.registerCommand('javadocPro.generateModuleInfo', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      void vscode.window.showWarningMessage('JavaDoc Pro: open a workspace folder first.');
      return;
    }

    const projectInfo = await getMavenProjectInfo();
    const moduleName = `${projectInfo.groupId || 'com.example'}.${projectInfo.artifactId || 'app'}`.replace(/[^a-zA-Z0-9.]/g, '');

    const existingCandidates = await vscode.workspace.findFiles('**/module-info.java', '**/target/**');
    if (existingCandidates.length > 0) {
      const open = await vscode.window.showWarningMessage(
        `module-info.java already exists at ${vscode.workspace.asRelativePath(existingCandidates[0])}.`,
        'Open Existing',
        'Cancel'
      );
      if (open === 'Open Existing') {
        await vscode.window.showTextDocument(existingCandidates[0]);
      }
      return;
    }

    const lines = [
      '/**',
      ` * Module descriptor for ${projectInfo.artifactId || 'this application'}.`,
      ' *',
      ' * Declares the packages this module exports and the modules it depends on.',
      ' * Update the {@code exports} and {@code requires} clauses below to match',
      ' * your project\'s actual public API surface and dependencies.',
      ' */',
      `module ${moduleName} {`,
      '    requires java.base;'
    ];
    if (projectInfo.isSpringBootProject) {
      lines.push('    requires spring.boot;', '    requires spring.context;');
    }
    lines.push('', '    // exports com.example.yourpackage;', '}', '');

    const targetUri = vscode.Uri.joinPath(folder.uri, 'src', 'main', 'java', 'module-info.java');
    await vscode.workspace.fs.writeFile(targetUri, Buffer.from(lines.join('\n'), 'utf8'));
    await vscode.window.showTextDocument(targetUri);
  });
}

/** Registers package-info / module-info generation commands. Call once during activation. */
export function registerModuleInfoCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(registerGeneratePackageInfo(), registerGenerateModuleInfo());
}
