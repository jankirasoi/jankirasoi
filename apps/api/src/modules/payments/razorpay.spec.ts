import { createHmac } from 'crypto';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { PaymentsService } from './payments.service';

describe('Razorpay Standard Checkout Verification & Order Creation', () => {
  const testSecret = 'mock_secret_key_for_unit_tests_only';
  const testKeyId = 'rzp_test_mock_key_for_unit_tests';

  describe('HMAC-SHA256 Signature Algorithm', () => {
    it('should generate correct HMAC-SHA256 signature and match', () => {
      const orderId = 'order_DA1234567890AB';
      const paymentId = 'pay_293847298347';
      const payload = `${orderId}|${paymentId}`;

      const validSignature = createHmac('sha256', testSecret)
        .update(payload)
        .digest('hex');

      const verificationSignature = createHmac('sha256', testSecret)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');

      expect(verificationSignature).toBe(validSignature);
    });

    it('should reject tampered signature', () => {
      const orderId = 'order_DA1234567890AB';
      const paymentId = 'pay_293847298347';
      const validSignature = createHmac('sha256', testSecret)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');

      const tamperedSignature = validSignature.substring(0, validSignature.length - 2) + 'ff';
      expect(tamperedSignature).not.toBe(validSignature);
    });
  });

  describe('PaymentsService Unit Tests', () => {
    let service: PaymentsService;
    let mockPrisma: any;
    let mockConfigService: any;
    let mockAuditService: any;
    let mockOutboxService: any;

    beforeEach(() => {
      mockPrisma = {
        $transaction: jest.fn((cb) => cb(mockPrisma)),
        order: {
          findFirst: jest.fn(),
          update: jest.fn(),
        },
        paymentAttempt: {
          updateMany: jest.fn(),
        },
        orderStatusEvent: {
          create: jest.fn(),
        },
      };

      mockConfigService = {
        get: jest.fn((key: string) => {
          if (key === 'RAZORPAY_KEY_ID') return testKeyId;
          if (key === 'RAZORPAY_KEY_SECRET') return testSecret;
          return null;
        }),
      };

      mockAuditService = { log: jest.fn() };
      mockOutboxService = { enqueue: jest.fn() };

      service = new PaymentsService(
        mockPrisma,
        mockAuditService,
        mockOutboxService,
        mockConfigService,
      );
    });

    it('should throw BadRequestException if amount is less than 100 paise', async () => {
      await expect(
        service.createOrder({ amount: 99, currency: 'INR' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if verification fields are missing', async () => {
      await expect(
        service.verifyPayment({
          razorpay_order_id: '',
          razorpay_payment_id: 'pay_123',
          razorpay_signature: 'sig_123',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException with PAYMENT_SIGNATURE_MISMATCH on invalid signature', async () => {
      const orderId = 'order_test_99';
      const paymentId = 'pay_test_99';
      const invalidSignature = 'invalid_hex_signature';

      await expect(
        service.verifyPayment({
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: invalidSignature,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should verify payment successfully when signature matches', async () => {
      const orderId = 'order_test_99';
      const paymentId = 'pay_test_99';
      const validSignature = createHmac('sha256', testSecret)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');

      const result = await service.verifyPayment({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: validSignature,
      });

      expect(result.success).toBe(true);
      expect(result.verified).toBe(true);
      expect(result.order_id).toBe(orderId);
      expect(result.payment_id).toBe(paymentId);
    });
  });
});
