import React, { useId, useRef, useState } from 'react';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-tw';
import { CheckCircle2, Eye, EyeOff, KeyRound, Lock } from 'lucide-react';
import {
  APPROVER_AUTH_EMAIL,
  changeApproverPassword,
  getSavedApproverName,
  setSavedApproverName,
  signInApproverWithPassword,
} from '../services/approvalAuthService';
import { ModalDialog } from './ModalDialog';

dayjs.locale('zh-tw');

export type ApproverModalMode = 'login_and_approve' | 'confirm_approve' | 'change_password';

interface ApproverAuthModalProps {
  open: boolean;
  mode: ApproverModalMode;
  selectedDate: string;
  liveItemCount: number;
  isRenewState: boolean;
  onClose: () => void;
  /** 驗證通過後執行核定（傳入本次填寫的最後審核人稱呼） */
  onApproveConfirmed: (approverName: string) => Promise<void>;
  onPasswordChanged?: () => void;
}

const ApproverAuthModalInner: React.FC<ApproverAuthModalProps> = ({
  open,
  mode,
  selectedDate,
  liveItemCount,
  isRenewState,
  onClose,
  onApproveConfirmed,
  onPasswordChanged,
}) => {
  const uid = useId();
  const formId = `${uid}-approver-form`;
  const [approverName, setApproverName] = useState(() => getSavedApproverName());
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const newPwRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');

    if (mode === 'change_password') {
      if (!password) {
        setErrorMsg('請輸入目前的審核密碼。');
        pwRef.current?.focus();
        return;
      }
      if (!newPassword || newPassword.length < 6) {
        setErrorMsg('新審核密碼請至少輸入 6 個字元。');
        newPwRef.current?.focus();
        return;
      }
      setSubmitting(true);
      try {
        await changeApproverPassword(password, newPassword);
        onPasswordChanged?.();
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error && err.message ? err.message : '修改密碼失敗，請重試。');
        pwRef.current?.focus();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanName = approverName.trim();
    if (!cleanName) {
      setErrorMsg('請輸入審核人稱呼（例如：王主管），以記錄最後審核人。');
      nameRef.current?.focus();
      return;
    }

    if (mode === 'login_and_approve') {
      if (!password) {
        setErrorMsg('請輸入審核密碼。');
        pwRef.current?.focus();
        return;
      }
      setSubmitting(true);
      try {
        await signInApproverWithPassword(cleanName, password);
        await onApproveConfirmed(cleanName);
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error && err.message ? err.message : '審核密碼驗證失敗，請重試。');
        pwRef.current?.focus();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // mode === 'confirm_approve'（已登入審核身分，直接更新最後審核人並核定）
    setSubmitting(true);
    try {
      setSavedApproverName(cleanName);
      await onApproveConfirmed(cleanName);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : '核定失敗，請重試。');
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    mode === 'change_password'
      ? '🔑 修改審核密碼'
      : mode === 'login_and_approve'
        ? isRenewState
          ? '🔐 審核人密碼登入並重新核定'
          : '🔐 審核人密碼登入並核定'
        : isRenewState
          ? '✅ 確認重新核定（清除【RENEW】與本輪標記）'
          : '✅ 確認核定整日工管表';

  return (
    <ModalDialog
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      allowLightDismiss={!submitting}
      title={title}
      subtitle={`${dayjs(selectedDate).format('YYYY/MM/DD（dd）')} 工管表｜一般人免登入即可填寫修改，僅審核核定需驗證密碼`}
      maxWidthClass="w-full max-w-md"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[48px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="submit"
            form={formId}
            disabled={submitting}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-5 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-800 disabled:opacity-50"
          >
            {mode === 'change_password' ? (
              <>
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                {submitting ? '變更密碼中…' : '確認修改密碼'}
              </>
            ) : mode === 'login_and_approve' ? (
              <>
                <Lock className="h-4 w-4" aria-hidden="true" />
                {submitting ? '驗證並核定中…' : isRenewState ? '登入並重新核定' : '登入並標示已核定'}
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {submitting ? '核定中…' : isRenewState ? '確認重新核定' : '確認已核定'}
              </>
            )}
          </button>
        </div>
      }
    >
      <form id={formId} method="post" onSubmit={handleSubmit} noValidate className="space-y-3.5">
        {/* 供瀏覽器密碼管理工具辨識共用審核帳號，不在畫面干擾使用者 */}
        <input
          type="email"
          name="username"
          autoComplete="username"
          value={APPROVER_AUTH_EMAIL}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="visually-hidden"
        />

        {mode !== 'change_password' && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-xs font-semibold leading-relaxed text-emerald-950">
            <p className="font-extrabold">
              即將核定 {dayjs(selectedDate).format('YYYY/MM/DD（dd）')} 當下版本（共 {liveItemCount} 項有效行程）
            </p>
            {isRenewState ? (
              <p className="mt-1">
                重新核定後：清除本輪【RENEW】、【NEW】、【更新】及【取消】標示，LINE 訊息恢復標示「【已核定】」並更新最後審核人（異動紀錄仍完整保留）。
              </p>
            ) : (
              <p className="mt-1">
                核定後：網頁與 LINE 訊息同步標示「【已核定】」與最後審核人；後續大家仍可免登入新增、修改或刪除，系統會自動切換為【RENEW】並反白標示異動項目。
              </p>
            )}
          </div>
        )}

        {mode !== 'change_password' && (
          <div>
            <label
              htmlFor="approver-display-name"
              className="mb-1 block text-sm font-extrabold text-slate-900"
            >
              審核人稱呼（記錄為最後審核人） <span aria-hidden="true" className="text-red-600">*</span>
            </label>
            <input
              ref={nameRef}
              id="approver-display-name"
              name="approverName"
              type="text"
              autoComplete="name"
              enterKeyHint={mode === 'login_and_approve' ? 'next' : 'done'}
              required
              value={approverName}
              onChange={(e) => {
                setApproverName(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              placeholder="例：王主管"
              className="min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600"
            />
          </div>
        )}

        {(mode === 'login_and_approve' || mode === 'change_password') && (
          <div>
            <label
              htmlFor="approver-current-password"
              className="mb-1 block text-sm font-extrabold text-slate-900"
            >
              {mode === 'change_password' ? '目前審核密碼' : '審核密碼'}{' '}
              <span aria-hidden="true" className="text-red-600">*</span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                ref={pwRef}
                id="approver-current-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint={mode === 'change_password' ? 'next' : 'done'}
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="請輸入審核密碼"
                className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-slate-400 bg-white px-3 text-base font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600"
              />
              <button
                type="button"
                aria-pressed={showPassword}
                aria-label={showPassword ? '隱藏審核密碼' : '顯示審核密碼'}
                onClick={() => setShowPassword((v) => !v)}
                className="inline-flex min-h-[48px] shrink-0 items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                {showPassword ? (
                  <>
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                    隱藏
                  </>
                ) : (
                  <>
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    顯示
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {mode === 'change_password' && (
          <div>
            <label
              htmlFor="approver-new-password"
              className="mb-1 block text-sm font-extrabold text-slate-900"
            >
              新審核密碼（至少 6 個字元） <span aria-hidden="true" className="text-red-600">*</span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                ref={newPwRef}
                id="approver-new-password"
                name="newPassword"
                type={showNewPassword ? 'text' : 'password'}
                autoComplete="new-password"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                minLength={6}
                required
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="請輸入至少 6 碼新密碼"
                className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-slate-400 bg-white px-3 text-base font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600"
              />
              <button
                type="button"
                aria-pressed={showNewPassword}
                aria-label={showNewPassword ? '隱藏新密碼' : '顯示新密碼'}
                onClick={() => setShowNewPassword((v) => !v)}
                className="inline-flex min-h-[48px] shrink-0 items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                {showNewPassword ? (
                  <>
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                    隱藏
                  </>
                ) : (
                  <>
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    顯示
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-xs font-extrabold leading-relaxed text-red-900"
          >
            ⛔ {errorMsg}
          </div>
        )}
      </form>
    </ModalDialog>
  );
};

export const ApproverAuthModal: React.FC<ApproverAuthModalProps> = (props) => {
  if (!props.open) return null;
  return <ApproverAuthModalInner key={`${props.mode}-${props.selectedDate}`} {...props} />;
};
