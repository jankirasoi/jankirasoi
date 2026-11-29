import { Module } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import {
  PaymentsController,
  DirectRazorpayController,
  WebhooksController,
  AdminPaymentsController,
} from './payments.controller';

@Module({
  controllers: [
    PaymentsController,
    DirectRazorpayController,
    WebhooksController,
    AdminPaymentsController,
  ],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
