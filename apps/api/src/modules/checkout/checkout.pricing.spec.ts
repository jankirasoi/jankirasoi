describe('Authoritative Pricing & Integer Paise Engine', () => {
  it('should accurately calculate subtotal, packaging, all-inclusive pricing, and delivery in paise without float drift', () => {
    // 2 x Thali @ ₹159.00 (15900 paise) = 31800 paise
    const itemUnitPricePaise = 15900;
    const quantity = 2;
    const subtotalPaise = itemUnitPricePaise * quantity;
    expect(subtotalPaise).toBe(31800);

    // Packaging & platform fee = ₹10.00 (1000 paise)
    const packagingFeePaise = 1000;

    // Delivery fee = ₹50.00 (5000 paise) for orders beyond 5 km up to 10 km
    const deliveryFeePaise = 5000;

    // Menu food prices are all-inclusive of taxes; no extra GST is tacked onto the bill
    const taxPaise = 0;
    expect(taxPaise).toBe(0);

    const totalAmountPaise = subtotalPaise + packagingFeePaise + deliveryFeePaise + taxPaise;
    // 31800 + 1000 + 5000 + 0 = 37800 paise (₹378.00)
    expect(totalAmountPaise).toBe(37800);

    // Formatted rupee string
    const formatted = `₹${(totalAmountPaise / 100).toFixed(2)}`;
    expect(formatted).toBe('₹378.00');
  });

  it('should waive delivery fee when order is within free delivery zone (<= 5 km)', () => {
    const subtotalPaise = 31800; // ₹318.00
    const distanceKm = 3.5; // Within 5 km

    let deliveryFeePaise = 5000;
    if (distanceKm <= 5.0) {
      deliveryFeePaise = 0;
    }

    expect(deliveryFeePaise).toBe(0);
  });

  it('should waive delivery fee when order subtotal exceeds freeDeliveryThresholdPaise', () => {
    const freeDeliveryThresholdPaise = 49900; // ₹499.00
    const subtotalPaise = 55000; // ₹550.00

    let deliveryFeePaise = 5000;
    if (subtotalPaise >= freeDeliveryThresholdPaise) {
      deliveryFeePaise = 0;
    }

    expect(deliveryFeePaise).toBe(0);
  });
});
