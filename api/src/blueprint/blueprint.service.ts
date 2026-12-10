import { Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { CIAM_FRAMEWORK_VERSION } from '../common/ip.util';

export interface BlueprintSection {
  id: string;
  filename: string;
  title: string;
  content: string;
  updated_at: string;
  has_mermaid: boolean;
  line_count: number;
}

export interface BlueprintResponse {
  app_code: string;
  app_name: string;
  framework_version: string;
  last_updated_at: string;
  sections: BlueprintSection[];
}

@Injectable()
export class BlueprintService {
  private resolveBlueprintDir(): string {
    const candidates = [
      process.env.BLUEPRINT_DIR,
      path.resolve(process.cwd(), 'docs/blueprint'),
      path.resolve(process.cwd(), '../docs/blueprint'),
      path.resolve(__dirname, '../../../docs/blueprint'),
      path.resolve(__dirname, '../../../../docs/blueprint'),
    ].filter((p): p is string => Boolean(p));

    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
          return candidate;
        }
      } catch {
        // continue
      }
    }

    throw new NotFoundException('ไม่พบโฟลเดอร์เอกสารพิมพ์เขียวระบบ (docs/blueprint)');
  }

  private extractTitle(content: string, fallback: string): string {
    const match = content.match(/^#\s+(.+)$/m);
    return match ? match[1].trim() : fallback;
  }

  listSections(): BlueprintResponse {
    const dir = this.resolveBlueprintDir();
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith('.md'))
      .sort((a, b) => a.localeCompare(b));

    let latestMs = 0;
    const sections: BlueprintSection[] = files.map((filename) => {
      const fullPath = path.join(dir, filename);
      const stat = fs.statSync(fullPath);
      const content = fs.readFileSync(fullPath, 'utf8');
      if (stat.mtimeMs > latestMs) {
        latestMs = stat.mtimeMs;
      }

      return {
        id: filename.replace(/\.md$/i, ''),
        filename,
        title: this.extractTitle(content, filename),
        content,
        updated_at: stat.mtime.toISOString(),
        has_mermaid: /```mermaid/i.test(content),
        line_count: content.split(/\r?\n/).length,
      };
    });

    return {
      app_code: 'worksync',
      app_name: 'WorkSync',
      framework_version: CIAM_FRAMEWORK_VERSION,
      last_updated_at: latestMs ? new Date(latestMs).toISOString() : new Date().toISOString(),
      sections,
    };
  }

  exportMergedMarkdown(): { filename: string; content: string; sectionsCount: number } {
    const data = this.listSections();
    const now = new Date();
    const yyyymmdd = now.toISOString().slice(0, 10).replace(/-/g, '');
    const filename = `WORKSYNC_SYSTEM_BLUEPRINT_${yyyymmdd}.md`;

    const banner = [
      `# ${data.app_name} — Enterprise System Blueprint`,
      '',
      `- **Application Code:** \`${data.app_code}\``,
      `- **Central IAM Framework Version:** \`${data.framework_version}\``,
      `- **Blueprint Last Updated:** ${data.last_updated_at}`,
      `- **Exported At:** ${now.toISOString()}`,
      '- **Security Notice (ISO 27001):** Zero-Secrets Documentation — No passwords, private keys, tokens, or secrets are included.',
      '',
      '---',
      '',
    ].join('\n');

    const body = data.sections.map((s) => s.content.trim()).join('\n\n---\n\n');

    return {
      filename,
      content: `${banner}${body}\n`,
      sectionsCount: data.sections.length,
    };
  }
}
