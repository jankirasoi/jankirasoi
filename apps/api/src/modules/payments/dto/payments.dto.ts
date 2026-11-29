import { IsString, IsNotEmpty, IsInt, Min, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateRazorpayOrderDto {
  @ApiProperty({ example: 42000, description: 'Order amount in paise (minimum 100 paise = ₹1.00)' })
  @IsInt()
  @Min(100)
  amount: number;

  @ApiPropertyOptional({ example: 'INR', default: 'INR' })
  @IsString()
  @IsOptional()
  currency?: string = 'INR';

  @ApiPropertyOptional({ example: 'ord_12345678', description: 'Internal order receipt ID' })
  @IsString()
  @IsOptional()
  receipt?: string;

  @ApiPropertyOptional({ example: { orderNumber: 'JR-20261129-1024' } })
  @IsOptional()
  notes?: Record<string, string>;
}

export class VerifyPaymentDto {
  @ApiPropertyOptional({ example: 'ord_918237190', description: 'Internal Order UUID or Receipt' })
  @IsString()
  @IsOptional()
  orderId?: string;

  @ApiPropertyOptional({ example: 'ord_918237190' })
  @IsString()
  @IsOptional()
  receipt?: string;

  @ApiPropertyOptional({ example: 'order_NXK92kd81ks9' })
  @IsString()
  @IsOptional()
  razorpayOrderId?: string;

  @ApiPropertyOptional({ example: 'order_NXK92kd81ks9' })
  @IsString()
  @IsOptional()
  razorpay_order_id?: string;

  @ApiPropertyOptional({ example: 'pay_NXK98al91ka' })
  @IsString()
  @IsOptional()
  razorpayPaymentId?: string;

  @ApiPropertyOptional({ example: 'pay_NXK98al91ka' })
  @IsString()
  @IsOptional()
  razorpay_payment_id?: string;

  @ApiPropertyOptional({ example: '9ef8a17684bc871239de981a8b6c5432...' })
  @IsString()
  @IsOptional()
  razorpaySignature?: string;

  @ApiPropertyOptional({ example: '9ef8a17684bc871239de981a8b6c5432...' })
  @IsString()
  @IsOptional()
  razorpay_signature?: string;
}

export class RefundOrderDto {
  @ApiProperty({ example: 42090, description: 'Amount in paise' })
  @IsInt()
  @Min(100)
  amountPaise: number;

  @ApiProperty({ example: 'Customer cancelled before food was prepared.' })
  @IsString()
  @IsNotEmpty()
  reason: string;
}
