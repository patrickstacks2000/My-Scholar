import React from 'react';
import { Smartphone } from 'lucide-react';
import {
  DISABLED_PAYMENT_METHODS_NOTE,
  ENABLED_PAYMENT_METHODS,
  PAYMENT_METHODS,
  type PaymentMethodId,
} from '../utils/subscription';

interface MobileMoneyCheckoutSectionProps {
  amountZmw: number | string;
  purposeLabel?: string;
  paymentMethod: PaymentMethodId;
  onSelectMethod: (method: PaymentMethodId) => void;
  payerPhone: string;
  onChangePhone: (value: string) => void;
  paymentReference: string;
  onChangeReference: (value: string) => void;
  idPrefix?: string;
  disabled?: boolean;
  compactColumns?: boolean;
}

export function MobileMoneyCheckoutSection({
  amountZmw,
  purposeLabel,
  paymentMethod,
  onSelectMethod,
  payerPhone,
  onChangePhone,
  paymentReference,
  onChangeReference,
  idPrefix = 'checkout',
  disabled = false,
  compactColumns = false,
}: MobileMoneyCheckoutSectionProps) {
  const activeProvider =
    PAYMENT_METHODS[paymentMethod]?.enabled
      ? PAYMENT_METHODS[paymentMethod]
      : ENABLED_PAYMENT_METHODS[0];

  const amountDisplay =
    typeof amountZmw === 'number'
      ? Number.isInteger(amountZmw)
        ? String(amountZmw)
        : amountZmw.toFixed(2)
      : String(amountZmw);

  return (
    <div className="space-y-4">
      {/* Provider Selector (Enabled Providers Only) */}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-800">
          Payment Method
        </legend>
        <div className="flex flex-wrap gap-2.5">
          {ENABLED_PAYMENT_METHODS.map((provider) => {
            const isSelected = activeProvider?.id === provider.id;
            return (
              <button
                key={provider.id}
                type="button"
                disabled={disabled}
                aria-pressed={isSelected}
                onClick={() => onSelectMethod(provider.id)}
                className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                  isSelected
                    ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{provider.label}</span>
                {provider.method && (
                  <span
                    className={`text-xs ${
                      isSelected ? 'text-slate-200' : 'text-slate-500'
                    }`}
                  >
                    · {provider.method}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-slate-500">{DISABLED_PAYMENT_METHODS_NOTE}</p>
      </fieldset>

      {/* Step-by-step Send Money Instructions */}
      {activeProvider && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
          <p className="text-xs font-semibold text-slate-900">
            {activeProvider.label} ({activeProvider.method}) Instructions
          </p>
          <ol className="list-decimal pl-4 space-y-1.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
            <li>
              Open <strong className="font-semibold text-slate-900">{activeProvider.label}</strong>{' '}
              on your phone and choose{' '}
              <strong className="font-semibold text-slate-900">{activeProvider.method}</strong>.
            </li>
            <li>
              Send{' '}
              <strong className="font-semibold text-slate-900 font-mono tabular-nums">
                ZMW {amountDisplay}
              </strong>
              {purposeLabel ? ` (${purposeLabel})` : ''} to{' '}
              <strong className="font-semibold text-slate-900 font-mono tabular-nums">
                {activeProvider.number}
              </strong>
              .
            </li>
            <li>
              Confirm the recipient name shows{' '}
              <strong className="font-semibold text-slate-900">
                {activeProvider.accountName}
              </strong>
              .
            </li>
            <li>
              Copy the{' '}
              <strong className="font-semibold text-slate-900">
                Transaction Reference / SMS ID
              </strong>{' '}
              from your {activeProvider.label} confirmation SMS and enter it below.
            </li>
          </ol>
        </div>
      )}

      {/* Payer Phone & Required Unique Reference */}
      <div
        className={`grid grid-cols-1 ${
          compactColumns ? '' : 'sm:grid-cols-2'
        } gap-4`}
      >
        <div>
          <label
            htmlFor={`${idPrefix}-payer-phone`}
            className="block text-sm font-medium text-slate-800 mb-1.5"
          >
            Your Airtel Phone Number
          </label>
          <input
            id={`${idPrefix}-payer-phone`}
            type="tel"
            required
            disabled={disabled}
            value={payerPhone}
            onChange={(e) => onChangePhone(e.target.value)}
            placeholder="0977123456 or +260977123456"
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
          />
          <p className="mt-1 text-xs text-slate-500">
            {activeProvider?.hint || 'Number used to send the Airtel Money payment.'}
          </p>
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-payment-ref`}
            className="block text-sm font-medium text-slate-800 mb-1.5"
          >
            Transaction Reference / SMS ID{' '}
            <span className="text-red-600" aria-hidden="true">
              *
            </span>
          </label>
          <input
            id={`${idPrefix}-payment-ref`}
            type="text"
            required
            disabled={disabled}
            value={paymentReference}
            onChange={(e) => onChangeReference(e.target.value)}
            placeholder="e.g. PP261218.0914.A12345"
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-50"
          />
          <p className="mt-1 text-xs text-slate-500">
            Required and unique — copied from your Airtel Money confirmation SMS.
          </p>
        </div>
      </div>
    </div>
  );
}
