import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import * as express from 'express';
import * as path from 'path';
import * as fs from 'fs';
import { AllExceptionsFilter } from './common/all-exceptions.filter';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://worksync.windowasia.com',
  'http://localhost',
  'http://127.0.0.1',
  'http://localhost:3000',
];

const BLOCKED_UPLOAD_EXTS = new Set(['.html', '.htm', '.svg', '.js', '.mjs', '.php', '.sh', '.exe']);
const INLINE_SAFE_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Explicit request body size limits (OWASP API4:2023)
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // Serve static upload files safely (prevent active XSS / script execution)
  const uploadDir = path.join(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  app.use('/uploads', (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ext = path.extname(req.path || '').toLowerCase();
    if (BLOCKED_UPLOAD_EXTS.has(ext)) {
      return res.status(403).json({ message: 'ไม่อนุญาตให้เข้าถึงไฟล์ประเภทนี้' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (ext && !INLINE_SAFE_IMAGE_EXTS.has(ext)) {
      res.setHeader('Content-Disposition', 'attachment');
    }
    next();
  });
  app.use('/uploads', express.static(uploadDir));

  // Strict CORS Allowlist (OWASP API8:2023 - never wildcard with credentials)
  const envOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedOrigins = new Set(envOrigins.length > 0 ? envOrigins : DEFAULT_ALLOWED_ORIGINS);

  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin) {
        return callback(null, true);
      }
      const cleanOrigin = origin.trim().replace(/\/+$/, '');
      if (allowedOrigins.has(cleanOrigin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Management-API-Key', 'X-Request-Timestamp'],
  });

  // Security Headers & Auth Cache-Control (OWASP API8:2023)
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const p = req.path || req.url || '';
    if (
      p.startsWith('/auth') ||
      p.startsWith('/api/auth') ||
      p.startsWith('/api/v1/auth') ||
      p.startsWith('/settings') ||
      p.startsWith('/api/settings')
    ) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  // Enable Global Validation Pipes & Safe Exception Filter
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());

  // Sanitized Request Logging Middleware (NEVER log req.body or secrets)
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    const start = Date.now();
    const cleanPath = (req.originalUrl || req.url || '').split('?')[0];
    res.on('finish', () => {
      const durationMs = Date.now() - start;
      console.log(`[HTTP] ${req.method} ${cleanPath} -> ${res.statusCode} (${durationMs}ms)`);
    });
    next();
  });

  const port = process.env.PORT || 4000;
  await app.listen(port, '0.0.0.0');
  console.log(`🚀 NestJS Backend API running on: http://0.0.0.0:${port}`);
}
bootstrap();
