import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import * as express from 'express';

/**
 * Global Exception Filter (OWASP API8:2023):
 * Suppresses internal stack traces, Prisma SQL details, and raw exception messages on 500 errors.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<express.Response>();
    const request = ctx.getRequest<express.Request>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();

      if (status >= 500) {
        this.logger.error(
          `HTTP ${status} on ${request.method} ${request.url}: ${exception.message}`,
          exception.stack,
        );
        return response.status(status).json({
          statusCode: status,
          message: 'เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง',
        });
      }

      if (typeof body === 'string') {
        return response.status(status).json({ statusCode: status, message: body });
      }
      return response.status(status).json(body);
    }

    const err = exception as any;
    this.logger.error(
      `Unhandled error on ${request?.method || 'UNKNOWN'} ${request?.url || ''}: ${err?.message || err}`,
      err?.stack,
    );

    if (response && !response.headersSent) {
      return response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง',
      });
    }
  }
}
