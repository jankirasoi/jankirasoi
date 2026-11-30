import {
  Injectable,
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../outbox/outbox.service';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { VerifyPaymentDto, RefundOrderDto, CreateRazorpayOrderDto } from './dto/payments.dto';
const Razorpay = require('razorpay');

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private razorpayClient: any = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly outboxService: OutboxService,
    private readonly configService: ConfigService,
  ) {
    this.initRazorpayClient();
  }

  private initRazorpayClient() {
    const raw_key_id = this.configService.get<string>('RAZORPAY_KEY_ID');
    const raw_key_secret = this.configService.get<string>('RAZORPAY_KEY_SECRET');
    const key_id = (raw_key_id || '').trim().replace(/^["']|["']$/g, '').trim();
    const key_secret = (raw_key_secret || '').trim().replace(/^["']|["']$/g, '').trim();
    if (key_id && key_secret) {
      this.razorpayClient = new Razorpay({ key_id, key_secret });
      this.logger.log(`Initialized Razorpay client with key_id: ${key_id.slice(0, 12)}... (len: ${key_id.length}), secret len: ${key_secret.length}`);
    }
  }

  /**
   * STEP 1: BACKEND - Create Razorpay Order
   * Endpoint: POST /api/v1/payments/create-order or /api/create-order
   * Minimum amount: 100 paise (₹1.00)
   */
  async createOrder(dto: CreateRazorpayOrderDto) {
    const key_id = this.configService.get<string>('RAZORPAY_KEY_ID');
    const key_secret = this.configService.get<string>('RAZORPAY_KEY_SECRET');

    if (!key_id || !key_secret) {
      this.logger.error('RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is not configured on server.');
      throw new UnauthorizedException('Razorpay credentials not configured on the server.');
    }

    if (!this.razorpayClient) {
      this.initRazorpayClient();
    }

    if (!dto.amount || dto.amount < 100) {
      throw new BadRequestException('Amount must be at least 100 paise (₹1.00)');
    }

    try {
      const currency = dto.currency || 'INR';
      const receipt = dto.receipt || `rcpt_${Date.now()}`;

      const options: any = {
        amount: Math.round(dto.amount),
        currency,
        receipt,
      };

      if (dto.notes) {
        options.notes = dto.notes;
      }

      const order = await this.razorpayClient.orders.create(options);

      return {
        order_id: order.id,
        id: order.id,
        amount: order.amount,
        currency: order.currency,
        key_id,
      };
    } catch (err: any) {
      this.logger.error(`Razorpay orders.create failed: ${err.message || err}`);

      if (err.statusCode === 401 || err.error?.code === 'BAD_REQUEST_ERROR' && err.error?.description?.includes('auth')) {
        throw new UnauthorizedException('Razorpay authentication failure. Verify Key ID and Secret.');
      }

      throw new InternalServerErrorException(
        err.error?.description || err.message || 'Razorpay order creation failed on payment gateway.'
      );
    }
  }

  /**
   * STEP 3: BACKEND - Verify Signature
   * Endpoint: POST /api/v1/payments/verify-payment or /api/verify-payment
   * Algorithm: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
   */
  async verifyPayment(dto: VerifyPaymentDto) {
    const secret = this.configService.get<string>('RAZORPAY_KEY_SECRET');
    if (!secret) {
      throw new InternalServerErrorException('RAZORPAY_KEY_SECRET is not configured on the server.');
    }

    const orderIdParam = dto.orderId || dto.receipt;
    const razorpayOrderId = dto.razorpayOrderId || dto.razorpay_order_id;
    const razorpayPaymentId = dto.razorpayPaymentId || dto.razorpay_payment_id;
    const razorpaySignature = dto.razorpaySignature || dto.razorpay_signature;

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      throw new BadRequestException('Missing required fields: razorpay_order_id, razorpay_payment_id, and razorpay_signature are mandatory.');
    }

    const generatedSignature = createHmac('sha256', secret)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest('hex');

    if (generatedSignature !== razorpaySignature) {
      this.logger.warn(`Signature mismatch for Razorpay order ${razorpayOrderId}: generated ${generatedSignature} != received ${razorpaySignature}`);
      throw new BadRequestException({
        code: 'PAYMENT_SIGNATURE_MISMATCH',
        message: 'Razorpay cryptographic payment signature verification failed.',
      });
    }

    // Atomically update Order and PaymentAttempt if orderId matches our internal database
    if (orderIdParam) {
      return this.prisma.$transaction(async (tx) => {
        const order = await tx.order.findFirst({
          where: {
            OR: [
              { id: orderIdParam },
              { orderNumber: orderIdParam },
            ],
          },
        });

        if (order) {
          // Idempotency guard: If payment already captured, return success without duplicate writes
          if (order.paymentStatus === 'CAPTURED') {
            return {
              success: true,
              verified: true,
              order_id: razorpayOrderId,
              payment_id: razorpayPaymentId,
              orderId: order.id,
              orderNumber: order.orderNumber,
              status: order.status,
              message: 'Payment already verified and order confirmed.',
            };
          }

          // Update payment attempt
          await tx.paymentAttempt.updateMany({
            where: { orderId: order.id, providerOrderId: razorpayOrderId },
            data: {
              providerPaymentId: razorpayPaymentId,
              status: 'CAPTURED',
              signatureVerified: true,
            },
          });

          // Update Order Status
          const updatedOrder = await tx.order.update({
            where: { id: order.id },
            data: {
              status: 'PLACED',
              paymentStatus: 'CAPTURED',
            },
          });

          await tx.orderStatusEvent.create({
            data: {
              orderId: order.id,
              fromStatus: order.status,
              toStatus: 'PLACED',
              actorType: 'SYSTEM',
              reason: `Payment verified via Razorpay Standard Checkout [${razorpayPaymentId}]`,
            },
          });

          // Enqueue notification outbox
          await this.outboxService.enqueue(
            'PAYMENT_CONFIRMED',
            {
              orderId: order.id,
              orderNumber: order.orderNumber,
              phone: order.customerPhone,
              amountPaise: order.totalAmountPaise,
            },
            tx,
          );

          return {
            success: true,
            verified: true,
            order_id: razorpayOrderId,
            payment_id: razorpayPaymentId,
            orderId: updatedOrder.id,
            orderNumber: updatedOrder.orderNumber,
            status: updatedOrder.status,
            message: 'Payment verified and order successfully confirmed.',
          };
        }

        return {
          success: true,
          verified: true,
          order_id: razorpayOrderId,
          payment_id: razorpayPaymentId,
          message: 'Payment signature verified successfully.',
        };
      });
    }

    return {
      success: true,
      verified: true,
      order_id: razorpayOrderId,
      payment_id: razorpayPaymentId,
      message: 'Payment signature verified successfully.',
    };
  }

  /**
   * Razorpay S2S Webhook handler
   */
  async handleRazorpayWebhook(rawBody: string, signature: string, payload: any) {
    const secret = this.configService.get<string>('RAZORPAY_WEBHOOK_SECRET');
    if (secret) {
      const expectedSignature = createHmac('sha256', secret)
        .update(rawBody)
        .digest('hex');

      if (expectedSignature !== signature) {
        throw new BadRequestException('Webhook signature verification failed');
      }
    }

    const eventId = payload.event_id || payload.id || `evt_${Date.now()}`;
    const eventType = payload.event;

    // Deduplicate event via PaymentEvent table
    const existing = await this.prisma.paymentEvent.findUnique({
      where: { providerEventId: eventId },
    });
    if (existing) {
      this.logger.log(`Ignoring duplicate webhook event: ${eventId}`);
      return { status: 'ignored_duplicate' };
    }

    await this.prisma.paymentEvent.create({
      data: {
        providerEventId: eventId,
        eventType,
        payload,
      },
    });

    if (eventType === 'payment.captured') {
      const payment = payload.payload?.payment?.entity;
      const rzpOrderId = payment?.order_id;
      if (rzpOrderId) {
        const attempt = await this.prisma.paymentAttempt.findFirst({
          where: { providerOrderId: rzpOrderId },
          include: { order: true },
        });
        if (attempt && attempt.order && attempt.order.paymentStatus !== 'CAPTURED') {
          await this.prisma.$transaction(async (tx) => {
            await tx.order.update({
              where: { id: attempt.orderId },
              data: { status: 'PLACED', paymentStatus: 'CAPTURED' },
            });
            await tx.paymentAttempt.update({
              where: { id: attempt.id },
              data: {
                status: 'CAPTURED',
                providerPaymentId: payment?.id || attempt.providerPaymentId,
                signatureVerified: true,
              },
            });
            await tx.orderStatusEvent.create({
              data: {
                orderId: attempt.orderId,
                fromStatus: attempt.order.status,
                toStatus: 'PLACED',
                actorType: 'SYSTEM',
                reason: `Payment verified via webhook [${payment?.id || 'event'}]`,
              },
            });
          });
        }
      }
    }
    return { status: 'ok' };
  }

  /**
   * Refund order via Razorpay API
   */
  async processRefund(orderId: string, dto: RefundOrderDto, adminId?: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { paymentAttempts: true },
    });
    if (!order) throw new NotFoundException('Order not found');

    const paymentAttempt = order.paymentAttempts.find((p) => p.status === 'CAPTURED');
    if (!paymentAttempt && order.paymentMethod === 'RAZORPAY') {
      throw new BadRequestException('Cannot refund order without captured online payment');
    }

    let providerRefundId: string;
    if (order.paymentMethod === 'RAZORPAY') {
      if (!this.razorpayClient || !paymentAttempt?.providerPaymentId) {
        throw new BadRequestException('Cannot process Razorpay refund: gateway not initialized or missing payment ID');
      }
      try {
        const rzpRefund = await this.razorpayClient.payments.refund(paymentAttempt.providerPaymentId, {
          amount: dto.amountPaise,
          notes: { reason: dto.reason },
        });
        providerRefundId = rzpRefund.id;
      } catch (err) {
        this.logger.error(`Razorpay refund failed: ${(err as Error).message}`);
        throw new BadRequestException(`Provider refund failed: ${(err as Error).message}`);
      }
    } else {
      providerRefundId = 'COD_REFUND_' + Date.now();
    }

    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.create({
        data: {
          orderId,
          providerRefundId,
          amountPaise: dto.amountPaise,
          reason: dto.reason,
          status: 'COMPLETED',
          initiatedBy: adminId || 'ADMIN',
        },
      });

      await tx.order.update({
        where: { id: orderId },
        data: {
          paymentStatus: 'REFUNDED',
          status: 'CANCELLED',
        },
      });

      await this.auditService.log({
        actorId: adminId,
        actorRole: 'ADMIN',
        action: 'ORDER_REFUNDED',
        entity: 'Order',
        entityId: orderId,
        newValue: { amountPaise: dto.amountPaise, providerRefundId },
        reason: dto.reason,
      });

      return refund;
    });
  }
}
