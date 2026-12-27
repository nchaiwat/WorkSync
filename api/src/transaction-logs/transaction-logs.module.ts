import { Global, Module } from '@nestjs/common';
import { TransactionLogsService } from './transaction-logs.service';
import { TransactionLogsController } from './transaction-logs.controller';
import { CiamLogShipperService } from './ciam-log-shipper.service';
import { PrismaModule } from '../prisma/prisma.module';

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [TransactionLogsController],
  providers: [TransactionLogsService, CiamLogShipperService],
  exports: [TransactionLogsService, CiamLogShipperService],
})
export class TransactionLogsModule {}
