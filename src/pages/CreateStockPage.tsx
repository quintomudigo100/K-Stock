import React, { useEffect, useMemo, useState } from 'react';
import Decimal from 'decimal.js';
import { AlertTriangle, CheckCircle2, Clock, Upload, Wallet } from 'lucide-react';
import { useExchangeStore } from '../store/useExchangeStore';
import { BLUEPRINT_CONSTRAINTS } from '../types/exchange';
import { formatKsh } from '../utils/formatters';

export function CreateStockPage() {
  const {
    account,
    companies,
    feeConfig,
    editingShareSymbol,
    setEditingShareSymbol,
    setActivePage,
    createCompanyStock,
    resubmitCompanyStock,
  } = useExchangeStore();

  const editingShare = useMemo(
    () =>
      editingShareSymbol
        ? companies.find((c) => c.symbol === editingShareSymbol && c.creatorUid === account.uid)
        : undefined,
    [editingShareSymbol, companies, account.uid],
  );

  const isResubmit = editingShare?.approvalStatus === 'declined';

  const [name, setName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [symbol, setSymbol] = useState('');
  const [sector, setSector] = useState('Technology & Fintech');
  const [description, setDescription] = useState('');
  const [totalSupply, setTotalSupply] = useState('1000000');
  const [initialSupply, setInitialSupply] = useState('1000');
  const [initialPrice, setInitialPrice] = useState('25.00');
  const [logoPreview, setLogoPreview] = useState('/src/assets/images/logo_nairobi_fintech_1797497965012.jpg');
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (editingShare) {
      setName(editingShare.name);
      setRegistrationNumber(editingShare.registrationNumber);
      setSymbol(editingShare.symbol);
      setSector(editingShare.sector);
      setDescription(editingShare.description);
      setTotalSupply(String(editingShare.totalSupply));
      setInitialSupply(String(editingShare.initialSupply || editingShare.circulatingSupply || editingShare.totalSupply));
      setInitialPrice(String(editingShare.initialPrice || editingShare.currentPrice));
      setLogoPreview(editingShare.logoUrl);
    }
  }, [editingShare]);

  const economics = useMemo(() => {
    const rawTotal = Number(totalSupply);
    const rawInitial = Number(initialSupply);
    const rawPrice = Number(initialPrice);

    const parsedTotal = Number.isFinite(rawTotal) ? Math.floor(rawTotal) : 0;
    const parsedInitial = Number.isFinite(rawInitial) ? Math.floor(rawInitial) : 0;
    const parsedPrice = Number.isFinite(rawPrice) ? rawPrice : 0;

    const requiredLiquidity =
      parsedInitial > 0 && parsedPrice > 0
        ? new Decimal(parsedInitial).mul(parsedPrice).toDecimalPlaces(2).toNumber()
        : 0;

    const creatorReserve = Math.max(0, parsedTotal - parsedInitial);
    const listingFee = isResubmit ? 0 : Number(feeConfig.listingFeeKsh ?? 0);
    const prevLockedLiquidity = isResubmit ? Number(editingShare?.ammLiquidityAmount ?? 0) : 0;
    const additionalLiquidityNeeded = isResubmit
      ? new Decimal(requiredLiquidity).minus(prevLockedLiquidity).toDecimalPlaces(2).toNumber()
      : requiredLiquidity;
    const netWalletDebit = new Decimal(Math.max(0, additionalLiquidityNeeded))
      .plus(listingFee)
      .toDecimalPlaces(2)
      .toNumber();

    const supplyExceeded = parsedTotal > 0 && parsedInitial > parsedTotal;
    const invalidInputs = parsedTotal <= 0 || parsedInitial <= 0 || parsedPrice <= 0;
    const insufficientAmmFunds =
      !invalidInputs &&
      (isResubmit
        ? additionalLiquidityNeeded > 0 && account.kshBalance < additionalLiquidityNeeded
        : account.kshBalance < requiredLiquidity);
    const insufficientTotalWithFee =
      !invalidInputs && !insufficientAmmFunds && account.kshBalance < netWalletDebit;

    let validationError: string | null = null;
    if (invalidInputs) {
      validationError =
        'Total supply, initial supply, and initial AMM price must all be greater than zero.';
    } else if (supplyExceeded) {
      validationError = 'Initial supply cannot exceed total supply.';
    } else if (insufficientAmmFunds) {
      validationError = isResubmit
        ? 'Insufficient funds to create this initial supply on the AMM.'
        : 'Insufficient funds. You do not have enough balance to create this initial supply at the selected AMM price.';
    } else if (insufficientTotalWithFee) {
      validationError = `Insufficient funds. Required AMM liquidity plus the ${formatKsh(listingFee)} listing fee totals ${formatKsh(netWalletDebit)}.`;
    }

    const ammSharePct =
      parsedTotal > 0 ? Math.min(100, Math.max(0, (parsedInitial / parsedTotal) * 100)) : 0;
    const reserveSharePct = Math.max(0, 100 - ammSharePct);

    return {
      parsedTotal,
      parsedInitial,
      parsedPrice,
      requiredLiquidity,
      creatorReserve,
      listingFee,
      prevLockedLiquidity,
      additionalLiquidityNeeded,
      netWalletDebit,
      supplyExceeded,
      invalidInputs,
      insufficientAmmFunds,
      validationError,
      ammSharePct,
      reserveSharePct,
      canSubmit: !validationError,
    };
  }, [totalSupply, initialSupply, initialPrice, account.kshBalance, feeConfig.listingFeeKsh, isResubmit, editingShare]);

  const handleFile = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const size = 160;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, size, size);
          setLogoPreview(canvas.toDataURL('image/jpeg', 0.85));
        }
      };
      if (typeof reader.result === 'string') img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !economics.canSubmit) return;
    setSubmitting(true);
    try {
      const payload = {
        name,
        registrationNumber,
        sector,
        description: description || `${name} corporate equity submitted for K-STOCK verification.`,
        logoUrl: logoPreview,
        totalSupply: economics.parsedTotal,
        initialSupply: economics.parsedInitial,
        initialPrice: economics.parsedPrice,
      };

      if (isResubmit && editingShare) {
        await resubmitCompanyStock(editingShare.symbol, payload);
      } else {
        await createCompanyStock({
          ...payload,
          symbol,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const applyAffordableMaxInitial = () => {
    const price = economics.parsedPrice;
    if (price <= 0) return;
    const usableCash = Math.max(0, account.kshBalance - economics.listingFee + (isResubmit ? economics.prevLockedLiquidity : 0));
    const maxByFunds = Math.floor(usableCash / price);
    const capped = economics.parsedTotal > 0 ? Math.min(economics.parsedTotal, maxByFunds) : maxByFunds;
    setInitialSupply(String(Math.max(1, capped)));
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">
            {isResubmit ? `Edit & Resubmit ${editingShare?.symbol}` : 'Submit Company Stock for Admin Approval'}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {isResubmit
              ? 'Adjust your total share cap, AMM initial supply, or company details and resubmit at zero extra fee'
              : `Define maximum Total Supply, fund Initial Supply on the AMM pool, and retain remaining shares in your creator wallet · Listing fee: ${formatKsh(feeConfig.listingFeeKsh)}`}
          </p>
        </div>
        {isResubmit && (
          <button
            type="button"
            onClick={() => {
              setEditingShareSymbol(null);
              setActivePage('dashboard');
            }}
            className="px-3 py-1.5 text-xs bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] text-slate-300 rounded"
          >
            Cancel Resubmission
          </button>
        )}
      </div>

      {isResubmit && editingShare?.rejectionReason ? (
        <div className="p-4 bg-rose-500/10 border border-rose-500/30 rounded-lg flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <div className="font-semibold text-rose-300">Previous Admin Decline Reason</div>
            <div className="text-slate-200">{editingShare.rejectionReason}</div>
          </div>
        </div>
      ) : (
        <div className="p-3.5 bg-[#11161F] border border-[#1E2633] rounded-lg flex items-start gap-3 text-xs text-slate-300">
          <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            New shares enter <span className="text-amber-400 font-semibold">Pending Approval</span> with your initial AMM liquidity locked. Once verified by an administrator, the <span className="text-emerald-400 font-semibold">Initial Supply</span> activates on the AMM pool at your starting price under <span className="font-mono">X·Y=K</span> pricing. All remaining creator reserve shares are <span className="text-amber-300 font-semibold">permanently locked (not sellable)</span> and may only be used to add liquidity to this stock.
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-[#11161F] border border-[#1E2633] rounded-lg p-6 space-y-5"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Stock / Company Legal Name</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={BLUEPRINT_CONSTRAINTS.COMPANY_NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Eldoret Solar Grid Ltd"
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-sm text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Business Registration Number</label>
            <input
              type="text"
              required
              minLength={4}
              maxLength={BLUEPRINT_CONSTRAINTS.REG_NUMBER_MAX}
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder="e.g. PVT-KE-2026-99142"
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Stock Ticker Symbol</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={10}
              disabled={Boolean(isResubmit)}
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              placeholder="e.g. ESGD"
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono uppercase text-sm text-amber-300 disabled:opacity-60 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Industry Sector</label>
            <select
              value={sector}
              onChange={(e) => setSector(e.target.value)}
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-sm text-white focus:outline-none focus:border-amber-500"
            >
              <option>Technology & Fintech</option>
              <option>Clean Energy</option>
              <option>AgriTech & Exports</option>
              <option>Maritime & Freight</option>
              <option>Telecoms & Cloud</option>
              <option>Manufacturing & Retail</option>
            </select>
          </div>

          {/* Total Supply beside Initial Supply */}
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Total Supply <span className="text-slate-500">(Maximum share cap)</span>
            </label>
            <input
              type="number"
              min="1"
              step="1"
              required
              value={totalSupply}
              onChange={(e) => setTotalSupply(e.target.value)}
              placeholder="1000000"
              className={`w-full px-3 py-2 bg-[#0B0F15] border rounded font-mono tabular-nums text-sm text-white focus:outline-none ${
                economics.supplyExceeded
                  ? 'border-rose-500 focus:border-rose-400'
                  : 'border-[#232B38] focus:border-amber-500'
              }`}
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-slate-400">
                Initial Supply <span className="text-slate-500">(AMM pool shares)</span>
              </label>
              <button
                type="button"
                onClick={applyAffordableMaxInitial}
                className="text-[11px] font-mono text-amber-400 hover:text-amber-300"
              >
                Max Affordable
              </button>
            </div>
            <input
              type="number"
              min="1"
              step="1"
              required
              value={initialSupply}
              onChange={(e) => setInitialSupply(e.target.value)}
              placeholder="1000"
              className={`w-full px-3 py-2 bg-[#0B0F15] border rounded font-mono tabular-nums text-sm text-white focus:outline-none ${
                economics.supplyExceeded || economics.insufficientAmmFunds
                  ? 'border-rose-500 focus:border-rose-400'
                  : 'border-[#232B38] focus:border-amber-500'
              }`}
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Initial Price (KSh per share)</label>
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              value={initialPrice}
              onChange={(e) => setInitialPrice(e.target.value)}
              placeholder="25.00"
              className={`w-full px-3 py-2 bg-[#0B0F15] border rounded font-mono tabular-nums text-sm text-white focus:outline-none ${
                economics.insufficientAmmFunds
                  ? 'border-rose-500 focus:border-rose-400'
                  : 'border-[#232B38] focus:border-amber-500'
              }`}
            />
          </div>

          {/* Live Funding Snapshot beside Initial Price */}
          <div className="bg-[#0B0F15] border border-[#1E2633] rounded px-3.5 py-2 flex flex-col justify-center gap-1 text-xs font-mono tabular-nums">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400 font-sans">Required AMM Liquidity</span>
              <span className={economics.insufficientAmmFunds ? 'text-rose-400 font-semibold' : 'text-emerald-400 font-semibold'}>
                {formatKsh(economics.requiredLiquidity)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400 font-sans inline-flex items-center gap-1">
                <Wallet className="w-3 h-3" />
                Your Wallet Balance
              </span>
              <span className="text-slate-100">{formatKsh(account.kshBalance)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400 font-sans">Remaining Creator Shares</span>
              <span className="text-amber-300 font-semibold">
                {economics.creatorReserve.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Validation Error Alert */}
        {economics.validationError && (
          <div
            role="alert"
            className="p-3.5 bg-rose-500/10 border border-rose-500/35 rounded-md flex items-start gap-2.5 text-xs text-rose-300"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <div>{economics.validationError}</div>
          </div>
        )}

        {/* Pre-Submission Allocation & AMM Liquidity Preview */}
        <div className="bg-[#0B0F15] border border-[#1E2633] rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-white">Pre-Submission Issuance Preview</div>
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
              {economics.canSubmit ? (
                <span className="text-emerald-400 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  AMM Liquidity Validated
                </span>
              ) : (
                <span className="text-rose-400">Action Blocked Until Valid</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
            <div>
              <div className="text-slate-500 font-sans text-[11px]">Total Shares</div>
              <div className="text-white font-semibold mt-0.5">
                {economics.parsedTotal.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-sans text-[11px]">Initial AMM Shares</div>
              <div className="text-emerald-400 font-semibold mt-0.5">
                {economics.parsedInitial.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-sans text-[11px]">Creator Reserve</div>
              <div className="text-amber-300 font-semibold mt-0.5">
                {economics.creatorReserve.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-sans text-[11px]">Starting Price</div>
              <div className="text-slate-100 font-semibold mt-0.5">
                {formatKsh(economics.parsedPrice)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-sans text-[11px]">Required Liquidity</div>
              <div className="text-emerald-400 font-semibold mt-0.5">
                {formatKsh(economics.requiredLiquidity)}
              </div>
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="h-2 w-full bg-[#161D27] rounded overflow-hidden flex">
              <div
                className="h-full bg-emerald-500 transition-all duration-200"
                style={{ width: `${economics.ammSharePct}%` }}
              />
              <div
                className="h-full bg-amber-500/80 transition-all duration-200"
                style={{ width: `${economics.reserveSharePct}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
              <span>
                AMM Pool (Circulating): <span className="text-emerald-400">{economics.ammSharePct.toFixed(1)}%</span>
              </span>
              <span>
                Creator Locked Reserve (Liquidity Only, Not Sellable):{' '}
                <span className="text-amber-300">{economics.reserveSharePct.toFixed(1)}%</span>
              </span>
            </div>
          </div>

          {isResubmit && (
            <div className="pt-2 border-t border-[#1E2633] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
              <span>Previously Locked AMM Liquidity: {formatKsh(economics.prevLockedLiquidity)}</span>
              <span>
                Adjustment:{' '}
                <span className={economics.additionalLiquidityNeeded > 0 ? 'text-amber-300' : 'text-emerald-400'}>
                  {economics.additionalLiquidityNeeded > 0
                    ? `-${formatKsh(economics.additionalLiquidityNeeded)} debit`
                    : economics.additionalLiquidityNeeded < 0
                      ? `+${formatKsh(Math.abs(economics.additionalLiquidityNeeded))} refund`
                      : 'KSh 0.00'}
                </span>
              </span>
            </div>
          )}
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Company Prospectus & Ownership Summary</label>
          <textarea
            rows={3}
            required
            maxLength={BLUEPRINT_CONSTRAINTS.DESCRIPTION_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe core Kenyan operations, director ownership verification, and revenue model..."
            className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-sm text-white focus:outline-none focus:border-amber-500"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1.5">Company Emblem / Logo Upload</label>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleFile(file);
            }}
            className={`border border-dashed rounded-md p-4 flex items-center justify-between gap-4 transition-colors ${
              isDragging ? 'border-amber-400 bg-amber-500/10' : 'border-[#2B3544] bg-[#0B0F15]'
            }`}
          >
            <div className="flex items-center gap-4">
              <img
                src={logoPreview}
                alt="Company emblem preview"
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-md object-cover border border-[#232B38]"
              />
              <div>
                <div className="text-sm text-slate-200 font-medium">Drag and drop logo file here</div>
                <div className="text-xs text-slate-500">PNG, JPG, or SVG · Verified during admin review</div>
              </div>
            </div>
            <label className="px-3.5 py-2 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] rounded text-xs font-medium text-slate-200 cursor-pointer flex items-center gap-2 whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              Choose File
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file);
                }}
              />
            </label>
          </div>
        </div>

        <div className="pt-3 border-t border-[#1E2633] flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="space-y-0.5 font-mono tabular-nums">
            <div className="text-slate-400 font-sans">
              {isResubmit ? (
                <>
                  Resubmission Fee: <span className="font-mono font-semibold text-emerald-400">KSH 0.00</span> (already paid)
                </>
              ) : (
                <>
                  Total Wallet Debit:{' '}
                  <span className="font-mono font-semibold text-amber-400">{formatKsh(economics.netWalletDebit)}</span>{' '}
                  <span className="text-slate-500">
                    ({formatKsh(economics.requiredLiquidity)} AMM + {formatKsh(economics.listingFee)} fee)
                  </span>
                </>
              )}
            </div>
            <div className="text-slate-500">
              Main Wallet Balance: {formatKsh(account.kshBalance)}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !economics.canSubmit}
            className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {submitting
              ? 'Submitting...'
              : isResubmit
                ? 'Save & Resubmit for Approval'
                : `Submit Share & Lock Liquidity (${formatKsh(economics.netWalletDebit)})`}
          </button>
        </div>
      </form>
    </div>
  );
}
