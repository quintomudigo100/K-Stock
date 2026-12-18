import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Clock, Upload } from 'lucide-react';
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
  const [initialSupply, setInitialSupply] = useState('1000000');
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
      setInitialSupply(String(editingShare.totalSupply));
      setInitialPrice(String(editingShare.currentPrice));
      setLogoPreview(editingShare.logoUrl);
    }
  }, [editingShare]);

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
    if (submitting) return;
    setSubmitting(true);
    try {
      const payload = {
        name,
        registrationNumber,
        sector,
        description: description || `${name} corporate equity submitted for K-STOCK verification.`,
        logoUrl: logoPreview,
        initialSupply: Math.max(1000, Number(initialSupply) || 1000000),
        initialPrice: Math.max(0.5, Number(initialPrice) || 25),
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

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">
            {isResubmit ? `Edit & Resubmit ${editingShare?.symbol}` : 'Submit Company Stock for Admin Approval'}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {isResubmit
              ? 'Update your company registration or prospectus details and resubmit at zero extra fee'
              : `New share listings enter Pending Approval and remain hidden from public trading until verified · Listing fee: ${formatKsh(feeConfig.listingFeeKsh)}`}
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
            All submitted shares enter <span className="text-amber-400 font-semibold">Pending Approval</span>. Administrators check business registration numbers, duplicate listings, ownership details, and compliance before listing on Markets, Spot Terminal, or AMM Swap.
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-[#11161F] border border-[#1E2633] rounded-lg p-6 space-y-5"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Company Legal Name</label>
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

          <div>
            <label className="block text-xs text-slate-400 mb-1">Initial Share Supply</label>
            <input
              type="number"
              min="1000"
              step="1000"
              required
              value={initialSupply}
              onChange={(e) => setInitialSupply(e.target.value)}
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Opening Valuation Price (KSH)</label>
            <input
              type="number"
              min="0.5"
              step="0.5"
              required
              value={initialPrice}
              onChange={(e) => setInitialPrice(e.target.value)}
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white focus:outline-none focus:border-amber-500"
            />
          </div>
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
          <div className="space-y-0.5">
            <div className="text-slate-400">
              {isResubmit ? (
                <>
                  Resubmission Fee: <span className="font-mono font-semibold text-emerald-400">KSH 0.00</span> (already paid)
                </>
              ) : (
                <>
                  Listing Submission Fee:{' '}
                  <span className="font-mono font-semibold text-amber-400">{formatKsh(feeConfig.listingFeeKsh)}</span> → Platform Treasury
                </>
              )}
            </div>
            <div className="text-slate-500 font-mono">
              Main Wallet Balance: {formatKsh(account.kshBalance)}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || (!isResubmit && account.kshBalance < feeConfig.listingFeeKsh)}
            className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {submitting
              ? 'Submitting...'
              : isResubmit
                ? 'Save & Resubmit for Approval'
                : `Submit Share for Approval (${formatKsh(feeConfig.listingFeeKsh)})`}
          </button>
        </div>
      </form>
    </div>
  );
}
