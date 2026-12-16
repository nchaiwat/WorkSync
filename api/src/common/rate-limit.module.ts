import { Global, Module } from '@nestjs/common';
import { TransactionLogsModule } from '../transaction-logs/transaction-logs.module';
import { RateLimitGuard, RateLimitService } from './rate-limit.guard';

@Global()
@Module({
  imports: [TransactionLogsModule],
  providers: [RateLimitService, RateLimitGuard],
  exports: [RateLimitService, RateLimitGuard],
})
export class RateLimitModule {}
