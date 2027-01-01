
import { Fragment } from 'react';
import { Assessment, RoleType, ExpenseClaim } from '../types.ts';
import { createBlankAssessment, EXPENSES_ENABLED, EXPENSE_GM_EMAIL } from '../constants.ts';
import AppraisalReport from './AppraisalReport.tsx';
import ManagerExpenses from './ManagerExpenses.tsx';
import AdminExpenses from './AdminExpenses.tsx';
import ExpenseClaims from './ExpenseClaims.tsx';
import ExpenseDashboard from './ExpenseDashboard.tsx';
import GmExpenses from './GmExpenses.tsx';
import AdminFxRates from './AdminFxRates.tsx';
import { expensesService, claimGroupKey } from '../services/expenses.ts';
import { supabaseService } from '../services/supabase.ts';
import React, { useState, useRef, useEffect, useCallback } from 'react';

interface AdminDashboardProps {
  assessments: Assessment[];
  currentUserEmail: string;
  role: RoleType;
  onReviewComplete: (updated: Assessment) => void;
  onUpdate: (updated: Assessment, immediate?: boolean) => void;
  onBulkUpload: (newAssessments: Assessment[]) => void;
  onDeleteAssessment: (id: string) => void;
  onRestoreBackup?: (assessments: Assessment[]) => void;
  isSyncing?: boolean;
  onForceSync?: () => void;
  // Routing for the signed-in manager's OWN expense claims (My Expenses tab):
  // their line manager on file, or the administrator when none is set.
  expenseProfile?: { staffName: string; managerEmail: string; managerName?: string };
}

const AdminDashboard: React.FC<AdminDashboardProps> = ({ 
  assessments, 
  currentUserEmail, 
  role, 
  onReviewComplete,
  onUpdate,
  onBulkUpload,
  onDeleteAssessment,
  onRestoreBackup,
  isSyncing,
  onForceSync,
  expenseProfile
}) => {
  const [selectedAssessment, setSelectedAssessment] = useState<Assessment | null>(null);
  const [activeTab, setActiveTab] = useState<'submissions' | 'management' | 'expenses' | 'my-expenses' | 'dashboard' | 'gm-approvals' | 'fx-rates'>(
    assessments.length === 0 && role === 'admin' ? 'management' : 'submissions'
  );
  const [isDownloading, setIsDownloading] = useState(false);

  // --- Expense claims state (manager: their team's claims; admin: all claims)
  const [expenseClaims, setExpenseClaims] = useState<ExpenseClaim[]>([]);
  const [expenseLoading, setExpenseLoading] = useState(false);
  const [expenseError, setExpenseError] = useState('');

  const loadExpenseClaims = useCallback(async () => {
    if (!EXPENSES_ENABLED) return;
    setExpenseLoading(true);
    setExpenseError('');
    const { data, error } = await expensesService.getClaims();
    if (error) setExpenseError(error);
    setExpenseClaims(data);
    setExpenseLoading(false);
  }, []);

  useEffect(() => {
    if (EXPENSES_ENABLED && (role === 'manager' || role === 'admin')) {
      loadExpenseClaims();
    }
  }, [role, loadExpenseClaims]);

  // Badge counts CLAIMS (submissions), not line items - a 5-item claim is one claim to review.
  const pendingExpenseCount = new Set(
    expenseClaims.filter(c => c.status === 'submitted').map(claimGroupKey)
  ).size;
  const expenseTabLabel = role === 'manager'
    ? `Expenses (${pendingExpenseCount})`
    : `Expenses (${expenseClaims.length})`;

  // The General Manager gets a dedicated FINAL-approval tab: claims her line
  // managers already approved and are waiting on her. RLS feeds this tab
  // exactly the rows stamped with her email, so it stays empty for everyone
  // else and no claim data leaks sideways.
  const isGm = (currentUserEmail || '').toLowerCase() === EXPENSE_GM_EMAIL.toLowerCase();
  const gmPendingCount = new Set(
    expenseClaims.filter(c => c.status === 'pending_gm').map(claimGroupKey)
  ).size;

  // Staff name clicked in the Expense Dashboard -> jump to the Expenses tab
  // scoped to that person's claims (cleared with "Show all").
  const [expensesStaffFocus, setExpensesStaffFocus] = useState<string | null>(null);
  
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Add Staff (manual registry entry, admin only) ---
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newManager, setNewManager] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [addMsg, setAddMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // --- Edit a person's registry entry (fix names, admin only) ---
  // Registry rows were bulk-imported from a CSV, so name inconsistencies
  // ("chan tai man" vs "CHAN TAI MAN", typos, the same manager spelled
  // three different ways) are baked into the records - and the Add Staff
  // flow plus manager grouping MATCH BY NAME, so consistency matters.
  // This lets the administrator correct Full Name / Manager Name /
  // Manager Email for ONE person across ALL their registry rows
  // (mid-year + final, drafts included) in a single save, riding the same
  // per-row cloud-sync path the review flow uses. The email itself is the
  // login identity (Supabase Auth + expense routing key), so it is
  // deliberately NOT editable here - a wrong email needs delete + re-add
  // via Add Staff.
  const [editing, setEditing] = useState<{ email: string; originalManagerEmail: string; rowId: string } | null>(null);
  const [editingDisplayName, setEditingDisplayName] = useState('');
  const [editName, setEditName] = useState('');
  const [editManagerName, setEditManagerName] = useState('');
  const [editManagerEmail, setEditManagerEmail] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editMsg, setEditMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // --- Set a new password inside the same edit panel (admin only) ---
  // The admin types a fresh password for the person's LOGIN account;
  // the set-staff-password function changes it server-side, so the
  // admin can hand over a working password without the email reset
  // link detour.
  const [editPw, setEditPw] = useState('');
  const [showEditPw, setShowEditPw] = useState(false);
  const [editPwBusy, setEditPwBusy] = useState(false);
  const [editPwMsg, setEditPwMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Everyone the admin could name as a line manager: every full name and
  // every manager name already present in the registry.
  const managerNameOptions = React.useMemo(() => {
    const names = new Set<string>();
    assessments.forEach(a => {
      const n = (a.employeeDetails?.fullName || '').trim();
      const m = (a.managerName || '').trim();
      if (n) names.add(n);
      if (m) names.add(m);
    });
    return Array.from(names).sort((x, y) => x.localeCompare(y));
  }, [assessments]);

  const handleAddStaff = async () => {
    setAddMsg(null);
    const name = newName.trim();
    const email = newEmail.toLowerCase().trim();
    const manager = newManager.trim();
    if (!name || !email || !newPassword || !manager) {
      setAddMsg({ ok: false, text: 'All four fields are required.' });
      return;
    }
    if (!email.includes('@') || email.includes(' ')) {
      setAddMsg({ ok: false, text: 'Enter a valid email address.' });
      return;
    }
    if (newPassword.length < 6) {
      setAddMsg({ ok: false, text: 'Password must be at least 6 characters.' });
      return;
    }
    // Resolve the manager NAME to the email on file (case-insensitive).
    const norm = (s: string) => s.toLowerCase().trim();
    const match =
      assessments.find(a => norm(a.employeeDetails?.fullName || '') === norm(manager)) ||
      assessments.find(a => norm(a.managerName || '') === norm(manager));
    if (!match) {
      setAddMsg({ ok: false, text: `No one called "${manager}" is in the registry yet. Add the manager first (CSV Upload Registry, or add them here first), then add their staff member.` });
      return;
    }
    const managerEmail = (match.employeeDetails.email || '').toLowerCase().trim();
    if (!managerEmail) {
      setAddMsg({ ok: false, text: `"${match.employeeDetails?.fullName}" has no email on file - fix their registry entry first.` });
      return;
    }
    if (assessments.some(a => (a.employeeDetails.email || '').toLowerCase().trim() === email)) {
      setAddMsg({ ok: false, text: `${email} is already in the registry.` });
      return;
    }
    setAddBusy(true);
    const res = await supabaseService.createStaffAuth({ fullName: name, email, password: newPassword, managerName: manager });
    setAddBusy(false);
    if (!res.success) {
      setAddMsg({ ok: false, text: res.error || 'Could not create the account.' });
      return;
    }
    // Registry rows via the same proven path as the CSV upload
    // (creates the mid-year + final records and syncs them to the cloud).
    onBulkUpload([createBlankAssessment(name, email, manager, managerEmail, [], `${name} added via Admin Hub on ${new Date().toISOString().split('T')[0]}`)]);
    const pwNote = res.authCreated === false
      ? ' NOTE: a login account already existed - its password was left unchanged, so use the password they already have.'
      : ` Login: ${email} / password as entered - share it with them for their first sign-in.`;
    setAddMsg({ ok: true, text: `${name} added to the registry under ${manager} (${managerEmail}).${pwNote}` });
    setNewName('');
    setNewEmail('');
    setNewPassword('');
    setNewManager('');
  };

  const startEdit = (a: Assessment) => {
    const email = (a.employeeDetails.email || '').toLowerCase().trim();
    setEditing({ email, originalManagerEmail: (a.managerEmail || '').toLowerCase().trim(), rowId: a.id });
    setEditingDisplayName(a.employeeDetails.fullName || email);
    setEditName(a.employeeDetails.fullName || '');
    setEditManagerName(a.managerName || '');
    setEditManagerEmail(a.managerEmail || '');
    setEditMsg(null);
    setEditPw('');
    setShowEditPw(false);
    setEditPwMsg(null);
  };

  /** Admin sets a fresh login password for the edited person. */
  const handleEditPassword = async () => {
    if (!editing) return;
    setEditPwMsg(null);
    if (!editing.email) {
      setEditPwMsg({ ok: false, text: 'This registry entry has no email on file - a login account cannot be found.' });
      return;
    }
    if (editPw.length < 6) {
      setEditPwMsg({ ok: false, text: 'Password must be at least 6 characters.' });
      return;
    }
    setEditPwBusy(true);
    const res = await supabaseService.setStaffPassword(editing.email, editPw, editingDisplayName);
    setEditPwBusy(false);
    if (!res.success) {
      setEditPwMsg({ ok: false, text: res.error || 'Could not update the password.' });
      return;
    }
    setEditPwMsg({
      ok: true,
      text: res.message || `Password updated for ${editing.email}. Their next sign-in needs the new password - share it with them directly.`
    });
    setEditPw('');
    setShowEditPw(false);
  };

  const handleEditSave = () => {
    if (!editing) return;
    setEditMsg(null);
    const name = editName.trim();
    const managerName = editManagerName.trim();
    const managerEmail = editManagerEmail.toLowerCase().trim();
    if (!name) { setEditMsg({ ok: false, text: 'Full Name cannot be empty.' }); return; }
    if (!managerName) { setEditMsg({ ok: false, text: 'Line Manager Name cannot be empty.' }); return; }
    if (!managerEmail.includes('@') || managerEmail.includes(' ')) {
      setEditMsg({ ok: false, text: 'Line Manager Email must be a valid email address - expense claims route to it.' });
      return;
    }
    if (managerEmail === editing.email && editing.originalManagerEmail !== editing.email) {
      setEditMsg({ ok: false, text: "A person cannot be their own line manager - enter the manager's own email address." });
      return;
    }
    // EVERY registry row of this person (mid-year + final, drafts included)
    // is corrected in one save so the pair can never disagree again. Each
    // row goes through the proven onUpdate path: state + cloud sync.
    const rows = assessments.filter(a => (a.employeeDetails.email || '').toLowerCase().trim() === editing.email);
    if (rows.length === 0) { setEditing(null); return; }
    setEditBusy(true);
    rows.forEach(row => {
      onUpdate({
        ...row,
        employeeDetails: { ...row.employeeDetails, fullName: name },
        managerName,
        managerEmail
      }, true);
    });
    setEditBusy(false);
    setEditing(null);
    alert(
      `Registry updated for ${name} (${rows.length} record${rows.length === 1 ? '' : 's'} saved).\n\n` +
      `- Future expense claims will show the corrected name and route to ${managerEmail}.\n` +
      `- Claims ALREADY submitted keep the name and manager they were submitted with - they are audit records.\n` +
      `- Tip: if you corrected a manager's name here, open the manager's own registry entry and fix it too, so the whole registry reads consistently.`
    );
  };

  const filteredAssessments = role === 'admin' 
    ? assessments 
    : assessments.filter(a => a.managerEmail.toLowerCase().trim() === currentUserEmail.toLowerCase().trim());

  const submissionsCount = filteredAssessments.filter(a => a.status === 'submitted').length;
  const registryCount = filteredAssessments.length;

  const parseCSV = (text: string): string[][] => {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentCell = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const nextChar = text[i+1];
      if (inQuotes) {
        if (char === '"' && nextChar === '"') { currentCell += '"'; i++; }
        else if (char === '"') { inQuotes = false; }
        else { currentCell += char; }
      } else {
        if (char === '"') { inQuotes = true; }
        else if (char === ',') { currentRow.push(currentCell.trim()); currentCell = ''; }
        else if (char === '\r' || char === '\n') {
          currentRow.push(currentCell.trim());
          if (currentRow.some(c => c !== '')) rows.push(currentRow);
          currentRow = []; currentCell = '';
          if (char === '\r' && nextChar === '\n') i++;
        } else { currentCell += char; }
      }
    }
    if (currentCell || currentRow.length > 0) {
      currentRow.push(currentCell.trim());
      if (currentRow.some(c => c !== '')) rows.push(currentRow);
    }
    return rows;
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const allRows = parseCSV(text);
        if (allRows.length < 2) throw new Error("The file is empty or missing data.");
        
        const dataRows = allRows.slice(1);
        const newEntries: Assessment[] = [];
        let invalidRows = 0;
        
        dataRows.forEach((row, idx) => {
          if (row.length < 2 || !row[1].includes('@')) { invalidRows++; return; }
          // Columns K/L (Manager/Employee Password) from the legacy template are
          // accepted but IGNORED - passwords are provisioned via Supabase Auth,
          // never stored in records.
          const [name, email, k1, k2, k3, k4, k5, devGoal, mName, mEmail] = row;
          if (!mEmail || !mEmail.includes('@')) { invalidRows++; return; } // manager email is required for portal access
          newEntries.push(createBlankAssessment(
            name || "No Name", 
            email.toLowerCase(), 
            mName || "No Manager", 
            mEmail.toLowerCase(), 
            [k1, k2, k3, k4, k5].filter(Boolean), 
            devGoal
          ));
        });

        if (newEntries.length > 0) {
          onBulkUpload(newEntries);
          setActiveTab('submissions');
          if (invalidRows > 0) alert(`${invalidRows} row(s) were skipped - each needs a valid staff email (column B) and manager email (column J).`);
        } else {
          alert("No valid entries were found in the CSV. Each row needs a staff email (column B) and a manager email (column J).");
        }
      } catch (err: any) { 
        alert(`CSV Upload Error: ${err.message}`); 
      }
      finally { if (fileInputRef.current) fileInputRef.current.value = ""; }
    };
    reader.readAsText(file);
  };

  const handleDownloadBackup = () => {
    const dataStr = JSON.stringify(assessments, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MetaBev_System_Backup_${new Date().toISOString().split('T')[0]}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExportExcel = () => {
    // Include everything staff/manager actually filled in: submitted + reviewed.
    // (Drafts are untouched templates and would only add noise.)
    const completed = assessments.filter(a => a.status === 'submitted' || a.status === 'reviewed');
    if (completed.length === 0) { alert("No submitted or reviewed assessments found."); return; }

    // Ratings are stored as long enum strings ("(1) SEE - Substantially
    // Exceeding Expectations"); export the compact form shown in the UI.
    const fmtRating = (r?: string) => (r ? String(r).split(' - ')[0] : 'N/A');

    // NOTE: mid-year reviews store their content in *midYear* fields
    // (midYearSelfComments / midYearManagerComments), NOT the final-year
    // fields. Both sets are exported so one file covers both review types.
    const headers = [
      'Staff Name', 'Staff Email', 'Position', 'Division', 'Manager', 'Manager Email',
      'Review Type', 'Status', 'Mid-Year Status',
      'KPI 1 Title', 'KPI 1 Description', 'KPI 1 Self Rating', 'KPI 1 Self Comments', 'KPI 1 Mgr Rating', 'KPI 1 Mgr Comments', 'KPI 1 Mid-Year Self', 'KPI 1 Mid-Year Mgr',
      'KPI 2 Title', 'KPI 2 Description', 'KPI 2 Self Rating', 'KPI 2 Self Comments', 'KPI 2 Mgr Rating', 'KPI 2 Mgr Comments', 'KPI 2 Mid-Year Self', 'KPI 2 Mid-Year Mgr',
      'KPI 3 Title', 'KPI 3 Description', 'KPI 3 Self Rating', 'KPI 3 Self Comments', 'KPI 3 Mgr Rating', 'KPI 3 Mgr Comments', 'KPI 3 Mid-Year Self', 'KPI 3 Mid-Year Mgr',
      'KPI 4 Title', 'KPI 4 Description', 'KPI 4 Self Rating', 'KPI 4 Self Comments', 'KPI 4 Mgr Rating', 'KPI 4 Mgr Comments', 'KPI 4 Mid-Year Self', 'KPI 4 Mid-Year Mgr',
      'KPI 5 Title', 'KPI 5 Description', 'KPI 5 Self Rating', 'KPI 5 Self Comments', 'KPI 5 Mgr Rating', 'KPI 5 Mgr Comments', 'KPI 5 Mid-Year Self', 'KPI 5 Mid-Year Mgr',
      'Work Effectiveness Self', 'Work Effectiveness Mgr', 'Work Effectiveness Comments', 'Work Effectiveness Mid-Year Self', 'Work Effectiveness Mid-Year Mgr',
      'Innovation Self', 'Innovation Mgr', 'Innovation Comments', 'Innovation Mid-Year Self', 'Innovation Mid-Year Mgr',
      'Analysing Self', 'Analysing Mgr', 'Analysing Comments', 'Analysing Mid-Year Self', 'Analysing Mid-Year Mgr',
      'Customer Focused Self', 'Customer Focused Mgr', 'Customer Focused Comments', 'Customer Focused Mid-Year Self', 'Customer Focused Mid-Year Mgr',
      'Results Orientation Self', 'Results Orientation Mgr', 'Results Orientation Comments', 'Results Orientation Mid-Year Self', 'Results Orientation Mid-Year Mgr',
      'Ownership Self', 'Ownership Mgr', 'Ownership Comments', 'Ownership Mid-Year Self', 'Ownership Mid-Year Mgr',
      'IDP Development Goal', 'IDP Staff Goals', 'IDP Assessor Roadmap', 'IDP Mid-Year Staff Goals', 'IDP Mid-Year Assessor Roadmap',
      'Staff Final Summary', 'Final Official Rating', 'Manager Executive Narrative', 'Mid-Year Staff Summary', 'Mid-Year Manager Narrative',
      'Submitted At', 'Reviewed At'
    ];

    const rows = completed.map(a => {
      const rowData: any[] = [
        a.employeeDetails.fullName,
        a.employeeDetails.email,
        a.employeeDetails.position,
        a.employeeDetails.division,
        a.managerName,
        a.managerEmail,
        a.reviewType === 'mid-year' ? 'Mid-Year Review' : 'Final Year Review',
        a.status,
        a.midYearStatus || ''
      ];

      const kpis = a.kpis || [];
      for (let i = 0; i < 5; i++) {
        const k = kpis[i];
        if (k) {
          rowData.push(
            k.title, k.description || '',
            fmtRating(k.selfRating), k.selfComments || '',
            fmtRating(k.managerRating), k.managerComments || '',
            k.midYearSelfComments || '', k.midYearManagerComments || ''
          );
        } else {
          rowData.push('', '', '', '', '', '', '', '');
        }
      }

      // Competency order mirrors the fixed header list; pad with blanks if
      // a legacy record has fewer entries.
      const comps = a.coreCompetencies || [];
      for (let i = 0; i < 6; i++) {
        const c = comps[i];
        if (c) {
          rowData.push(
            fmtRating(c.selfRating), fmtRating(c.managerRating), c.managerComments || '',
            c.midYearSelfComments || '', c.midYearManagerComments || ''
          );
        } else {
          rowData.push('', '', '', '', '');
        }
      }

      rowData.push(
        a.developmentPlan?.developmentGoal || '',
        a.developmentPlan?.selfComments || '',
        a.developmentPlan?.managerComments || '',
        a.developmentPlan?.midYearSelfComments || '',
        a.developmentPlan?.midYearManagerComments || ''
      );

      rowData.push(
        a.overallPerformance?.selfComments || '',
        fmtRating(a.overallPerformance?.managerRating),
        a.overallPerformance?.managerComments || '',
        a.overallPerformance?.midYearSelfComments || '',
        a.overallPerformance?.midYearManagerComments || ''
      );

      rowData.push(a.submittedAt || a.midYearSubmittedAt || 'N/A', a.reviewedAt || 'N/A');

      return rowData.map(val => {
        let str = String(val === undefined || val === null ? '' : val);
        // Guard against CSV/Excel formula injection (=, +, -, @ prefixes)
        str = str.replace(/^([=+\-@\t\r])/, "'$1");
        return `"${str.replace(/"/g, '""')}"`;
      }).join(",");
    });

    const csvContent = "\uFEFF" + headers.join(",") + "\n" + rows.join("\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `MetaBev_Comprehensive_Report_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  const handleDownloadPDF = async (name: string, type: string) => {
    const element = document.getElementById('appraisal-report');
    if (!element) return;
    setIsDownloading(true);
    
    try {
      // Loaded on demand so the large PDF library stays out of the main bundle
      const { default: html2pdf } = await import('html2pdf.js');
      const opt = {
        margin: 10,
        filename: `Appraisal_${name.replace(/\s+/g, '_')}_${type}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true, letterRendering: true, logging: false },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] }
      };

      await html2pdf().set(opt).from(element).save();
    } catch (err) {
      console.error('PDF generation failed:', err);
      alert('Sorry, the PDF could not be generated. Please try again.');
    } finally {
      setIsDownloading(false);
    }
  };

  if (selectedAssessment) {
    const isReviewed = selectedAssessment.status === 'reviewed';
    return (
      <div className="space-y-8 animate-in fade-in duration-300 pb-20">
        <div className="flex justify-between items-center no-print">
          <button onClick={() => setSelectedAssessment(null)} className="text-sm font-bold text-brand-600 hover:underline flex items-center gap-1">
            &larr; Back to Dashboard
          </button>
          <div className="flex gap-4 items-center">
            {isReviewed && (
              <button onClick={() => handleDownloadPDF(selectedAssessment.employeeDetails.fullName, selectedAssessment.reviewType)} disabled={isDownloading} className="px-6 py-2 bg-slate-900 text-white rounded-lg text-xs font-bold hover:bg-slate-800 flex items-center gap-2 disabled:opacity-50">
                {isDownloading ? 'Preparing PDF...' : 'Download PDF'}
              </button>
            )}
          </div>
        </div>
        <AppraisalReport 
          assessment={selectedAssessment} 
          isEditable={!isReviewed} 
          isDownloading={isDownloading} 
          onUpdate={(upd, immediate) => {
            setSelectedAssessment(upd);
            onUpdate(upd, immediate);
          }} 
          onFinalize={(final) => { onReviewComplete(final); setSelectedAssessment(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }} 
        />
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in slide-in-from-bottom-4 duration-500">
      <div className="flex flex-col md:flex-row justify-between items-center gap-4 border-b pb-4 no-print">
        <div className="flex gap-6">
          <button onClick={() => setActiveTab('submissions')} className={`pb-4 px-2 text-sm font-bold transition-all relative ${activeTab === 'submissions' ? 'text-brand-600' : 'text-slate-400'}`}>
            Submissions ({submissionsCount})
            {activeTab === 'submissions' && <div className="absolute bottom-0 left-0 right-0 h-1 bg-brand-600"></div>}
          </button>
          <button onClick={() => setActiveTab('management')} className={`pb-4 px-2 text-sm font-bold transition-all relative ${activeTab === 'management' ? 'text-brand-600' : 'text-slate-400'}`}>
            Staff Registry ({registryCount})
            {activeTab === 'management' && <div className="absolute bottom-0 left-0 right-0 h-1 bg-brand-600"></div>}
          </button>
          {EXPENSES_ENABLED ? (
            <button onClick={() => setActiveTab('expenses')} className={`pb-4 px-2 text-sm font-bold transition-all relative ${activeTab === 'expenses' ? 'text-brand-600' : 'text-slate-400'}`}>
              {expenseTabLabel}
              {activeTab === 'expenses' && <div className="absolute bottom-0 left-0 right-0 h-1 bg-brand-600"></div>}
            </button>
          ) : (
            <button disabled title="Expense Claims - coming soon" className="pb-4 px-2 text-sm font-bold text-slate-300 cursor-not-allowed flex items-center gap-2">
              Expenses
              <span className="px-2 py-0.5 rounded-full text-[8px] font-bold uppercase tracking-widest bg-slate-100 text-slate-400 border border-slate-200">Soon</span>
            </button>
          )}
          {role === 'manager' && EXPENSES_ENABLED && (
            <button onClick={() => setActiveTab('my-expenses')} className={`pb-4 px-2 text-sm font-bold transition-all relative ${activeTab === 'my-expenses' ? 'text-brand-600' : 'text-slate-400'}`}>
              My Expenses
              {activeTab === 'my-expenses' && <div className="absolute bottom-0 left-0 right-0 h-1 bg-brand-600"></div>}
            </button>
          )}
          {role === 'manager' && EXPENSES_ENABLED && isGm && (
            <button onClick={() => setActiveTab('gm-approvals')} className={`pb-4 px-2 text-sm font-bold transition-all relative ${activeTab === 'gm-approvals' ? 'text-brand-600' : gmPendingCount > 0 ? 'text-amber-600' : 'text-slate-400'}`}>
              GM Approvals ({gmPendingCount})
              {gmPendingCount > 0 && activeTab !== 'gm-approvals' && (
                <span className="absolute top-1 -right-1 w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
              )}
              {activeTab === 'gm-approvals' && <div className="absolute bottom-0 left-0 right-0 h-1 bg-brand-600"></div>}
            </button>
          )}
          {role === 'manager' && EXPENSES_ENABLED && (
            <button onClick={() => setActiveTab('dashboard')} className={`pb-4 px-2 text-sm font-bold transition-all relative ${activeTab === 'dashboard' ? 'text-brand-600' : 'text-slate-400'}`}>
              Dashboard
              {activeTab === 'dashboard' && <div className="absolute bottom-0 left-0 right-0 h-1 bg-brand-600"></div>}
            </button>
          )}
          {role === 'admin' && EXPENSES_ENABLED && (
            <button onClick={() => setActiveTab('fx-rates')} className={`pb-4 px-2 text-sm font-bold transition-all relative ${activeTab === 'fx-rates' ? 'text-brand-600' : 'text-slate-400'}`}>
              FX Rates
              {activeTab === 'fx-rates' && <div className="absolute bottom-0 left-0 right-0 h-1 bg-brand-600"></div>}
            </button>
          )}
        </div>
        
        {role === 'admin' && (
          <div className="flex flex-wrap gap-3">
             {activeTab === 'management' && (
               <button onClick={handleDownloadBackup} title="Export entire system state as JSON" className="bg-white border border-slate-200 text-slate-600 px-4 py-2 rounded-lg text-xs font-bold hover:bg-slate-50 transition-colors flex items-center gap-2">
                 <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" /></svg>
                 System Backup
               </button>
             )}
             {activeTab === 'management' && assessments.length > 0 && (
               <button onClick={onForceSync} disabled={isSyncing} className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 shadow-sm ${isSyncing ? 'bg-slate-100 text-slate-400' : 'bg-blue-600 text-white hover:bg-blue-700'}`}>
                 {isSyncing ? 'Syncing...' : 'Force Cloud Sync'}
               </button>
             )}
             <button onClick={handleExportExcel} className="bg-green-50 border border-green-200 text-green-700 px-4 py-2 rounded-lg text-xs font-bold hover:bg-green-100 transition-colors">Export Report</button>
             <button onClick={() => { setShowAddStaff(v => !v); setActiveTab('management'); setAddMsg(null); }} className="bg-brand-600 text-white px-4 py-2 rounded-lg text-xs font-bold hover:bg-brand-700 transition-colors">+ Add Staff</button>
             <button onClick={() => fileInputRef.current?.click()} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-xs font-bold hover:bg-slate-800 transition-colors">Upload Registry</button>
             <input type="file" accept=".csv" ref={fileInputRef} onChange={handleCsvUpload} className="hidden" />
          </div>
        )}
      </div>

      {activeTab === 'expenses' ? (
        EXPENSES_ENABLED ? (
          role === 'manager' ? (
            <ManagerExpenses
              claims={expenseClaims}
              isLoading={expenseLoading}
              error={expenseError}
              currentUserEmail={currentUserEmail}
              onRefresh={loadExpenseClaims}
              focusStaffEmail={expensesStaffFocus}
              onClearFocusStaff={() => setExpensesStaffFocus(null)}
            />
          ) : (
            <AdminExpenses
              claims={expenseClaims}
              isLoading={expenseLoading}
              error={expenseError}
              currentUserEmail={currentUserEmail}
              onRefresh={loadExpenseClaims}
            />
          )
        ) : (
          <div className="bg-white rounded-3xl border p-12 text-center">
            <p className="text-sm font-bold text-slate-400">Expense Claims are coming soon.</p>
            <p className="text-xs text-slate-300 mt-1">This module is being finalised and will open to staff shortly.</p>
          </div>
        )
      ) : activeTab === 'my-expenses' ? (
        <ExpenseClaims
          staffName={expenseProfile?.staffName || currentUserEmail}
          staffEmail={currentUserEmail}
          managerEmail={expenseProfile?.managerEmail || ''}
          managerName={expenseProfile?.managerName}
        />
      ) : activeTab === 'gm-approvals' ? (
        <GmExpenses
          claims={expenseClaims}
          isLoading={expenseLoading}
          error={expenseError}
          currentUserEmail={currentUserEmail}
          onRefresh={loadExpenseClaims}
        />
      ) : activeTab === 'dashboard' ? (
        <ExpenseDashboard
          currentUserEmail={currentUserEmail}
          isGm={isGm}
          onOpenStaffClaims={(email) => { setExpensesStaffFocus(email); setActiveTab('expenses'); }}
        />
      ) : activeTab === 'fx-rates' ? (
        <AdminFxRates currentUserEmail={currentUserEmail} />
      ) : (
      <>
      {role === 'admin' && showAddStaff && (
        <div className="bg-white rounded-3xl shadow-xl border p-8 mb-6 no-print">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-800">Add a new staff member</h3>
              <p className="text-xs text-slate-400 mt-1">Creates their login account (Supabase Auth) AND adds them to the Staff Registry under their line manager. The manager must already exist in the registry.</p>
            </div>
            <button onClick={() => { setShowAddStaff(false); setAddMsg(null); }} className="text-slate-300 hover:text-slate-500 text-2xl leading-none" title="Close">&times;</button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Full Name</label>
              <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Jenny Wong" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Email Address</label>
              <input type="email" value={newEmail} onChange={e => setNewEmail(e.target.value)} placeholder="jenny.wong@meta-bev.com" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Password</label>
              <div className="relative">
                <input type={showNewPw ? 'text' : 'password'} value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="At least 6 characters" className="w-full rounded-xl border border-slate-200 px-4 py-3 pr-16 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
                <button type="button" onClick={() => setShowNewPw(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-slate-600">{showNewPw ? 'Hide' : 'Show'}</button>
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Line Manager Name</label>
              <input list="add-staff-manager-names" value={newManager} onChange={e => setNewManager(e.target.value)} placeholder="Start typing to pick from the registry" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
              <datalist id="add-staff-manager-names">
                {managerNameOptions.map(n => <option key={n} value={n} />)}
              </datalist>
            </div>
          </div>
          {addMsg && (
            <div className={`mt-4 rounded-xl px-4 py-3 text-xs font-bold leading-relaxed ${addMsg.ok ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
              {addMsg.text}
            </div>
          )}
          <div className="flex items-center gap-3 mt-5">
            <button onClick={handleAddStaff} disabled={addBusy} className={`px-5 py-2.5 rounded-lg text-xs font-bold text-white transition-colors ${addBusy ? 'bg-slate-300 cursor-not-allowed' : 'bg-brand-600 hover:bg-brand-700'}`}>
              {addBusy ? 'Creating...' : 'Add Staff Member'}
            </button>
            <span className="text-[11px] text-slate-400">They appear in the registry immediately. Note: the Expense Claims tab is only shown to pilot accounts until go-live.</span>
          </div>
        </div>
      )}
      <div className="bg-white rounded-3xl shadow-xl border overflow-hidden no-print">
        <table className="w-full text-left">
          <thead className="bg-slate-50 border-b">
            <tr>
              <th className="px-8 py-5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Staff Member</th>
              <th className="px-8 py-5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Manager</th>
              <th className="px-8 py-5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Status</th>
              <th className="px-8 py-5 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-center">Score</th>
              <th className="px-8 py-5 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {(activeTab === 'submissions' 
              ? filteredAssessments.filter(a => a.status === 'submitted' || a.status === 'reviewed') 
              : filteredAssessments
            ).map(a => {
              const getStatusDisplay = () => {
                if (a.status === 'reviewed') return { text: 'Completed', classes: 'bg-green-50 text-green-700 border-green-200' };
                if (a.status === 'submitted') {
                  const isMidYear = a.reviewType === 'mid-year';
                  return { 
                    text: isMidYear ? 'Mid-Year Submitted' : 'Final Submitted', 
                    classes: isMidYear ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-brand-50 text-brand-700 border-brand-200' 
                  };
                }
                return { text: 'Draft', classes: 'bg-slate-50 text-slate-400 border-slate-200' };
              };
              const status = getStatusDisplay();

              return (
                <Fragment key={a.id}>
                <tr className="hover:bg-slate-50 group">
                  <td className="px-8 py-6">
                    <div className="flex flex-col">
                      <p className="text-sm font-bold text-slate-800">{a.employeeDetails.fullName}</p>
                      <p className={`text-[10px] font-bold uppercase tracking-tight ${a.reviewType === 'mid-year' ? 'text-brand-600' : 'text-blue-600'}`}>
                        {a.reviewType === 'mid-year' ? 'Mid-Year' : 'Final Year'}
                      </p>
                    </div>
                    <p className="text-[11px] text-slate-400">{a.employeeDetails.email}</p>
                  </td>
                  <td className="px-8 py-6">
                    <p className="text-sm font-medium text-slate-600">{a.managerName}</p>
                    <p className="text-[11px] text-slate-400">{a.managerEmail}</p>
                  </td>
                  <td className="px-8 py-6">
                    <span className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest border ${status.classes}`}>
                      {status.text}
                    </span>
                  </td>
                  <td className="px-8 py-6 text-center">
                    {a.reviewType === 'final' && a.overallPerformance.managerRating ? (
                      <span className="text-sm font-bold text-slate-800">
                        {a.overallPerformance.managerRating.split(' - ')[0]}
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-slate-300 uppercase tracking-widest italic">N/A</span>
                    )}
                  </td>
                  <td className="px-8 py-6 text-right">
                     <div className="flex justify-end gap-3">
                      <button onClick={() => setSelectedAssessment(a)} className="text-xs font-bold text-brand-600 uppercase tracking-widest hover:underline">
                        {a.status === 'submitted' ? 'Review & Rate' : a.status === 'reviewed' ? 'View Report' : 'View Details'}
                      </button>
                      {role === 'admin' && (
                        <button onClick={() => startEdit(a)} className="text-xs font-bold text-slate-400 uppercase tracking-widest hover:text-slate-600">
                          Edit
                        </button>
                      )}
                      {role === 'admin' && (
                        <button onClick={() => onDeleteAssessment(a.id)} className="text-xs font-bold text-red-400 uppercase tracking-widest hover:text-red-600 opacity-0 group-hover:opacity-100 transition-opacity">
                          Delete
                        </button>
                      )}
                     </div>
                  </td>
                </tr>
                {role === 'admin' && editing && editing.rowId === a.id && (
                  <tr className="bg-slate-50">
                    <td colSpan={5} className="px-8 py-6">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <h3 className="text-sm font-bold text-slate-800">Edit registry entry{editingDisplayName ? ` - ${editingDisplayName}` : ''}</h3>
                          <p className="text-[11px] text-slate-400 mt-1">
                            Editing <span className="font-bold text-slate-500">{editing.email}</span>. Your corrections are saved to ALL of this person's registry records (mid-year + final) in one go, so the pair can never disagree again. The email address is the login identity and cannot be changed here - if the email itself is wrong, delete this entry and re-add the person via Add Staff.
                          </p>
                        </div>
                        <button onClick={() => { setEditing(null); setEditMsg(null); setEditPwMsg(null); }} className="text-slate-300 hover:text-slate-500 text-2xl leading-none" title="Close">&times;</button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Full Name</label>
                          <input value={editName} onChange={e => setEditName(e.target.value)} placeholder="e.g. Jenny Wong" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Line Manager Name</label>
                          <input list="edit-staff-manager-names" value={editManagerName} onChange={e => setEditManagerName(e.target.value)} placeholder="Start typing to pick from the registry" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
                          <datalist id="edit-staff-manager-names">
                            {managerNameOptions.map(n => <option key={n} value={n} />)}
                          </datalist>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Line Manager Email</label>
                          <input type="email" value={editManagerEmail} onChange={e => setEditManagerEmail(e.target.value)} placeholder="manager@meta-bev.com" className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
                        </div>
                      </div>
                      <div className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Login password (optional)</p>
                            <p className="text-[11px] text-slate-400 mt-0.5">Set a new password for this person's login and hand it to them directly - their next sign-in needs it. If they have no login account yet, one is created with this password. Sessions already open elsewhere expire on their own within the hour.</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type={showEditPw ? 'text' : 'password'}
                              value={editPw}
                              onChange={e => setEditPw(e.target.value)}
                              placeholder="New password (min 6 characters)"
                              className="w-56 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
                            />
                            <button onClick={() => setShowEditPw(v => !v)} className="text-[11px] font-bold text-slate-400 hover:text-slate-600 uppercase tracking-widest">
                              {showEditPw ? 'Hide' : 'Show'}
                            </button>
                            <button onClick={handleEditPassword} disabled={editPwBusy || !editPw} className={`px-4 py-2 rounded-lg text-xs font-bold text-white transition-colors ${editPwBusy || !editPw ? 'bg-slate-300 cursor-not-allowed' : 'bg-slate-700 hover:bg-slate-800'}`}>
                              {editPwBusy ? 'Updating...' : 'Update Password'}
                            </button>
                          </div>
                        </div>
                        {editPwMsg && (
                          <div className={`mt-3 rounded-lg px-3 py-2 text-xs font-bold leading-relaxed ${editPwMsg.ok ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                            {editPwMsg.text}
                          </div>
                        )}
                      </div>
                      {editMsg && (
                        <div className={`mt-4 rounded-xl px-4 py-3 text-xs font-bold leading-relaxed ${editMsg.ok ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                          {editMsg.text}
                        </div>
                      )}
                      <div className="flex items-center gap-3 mt-4">
                        <button onClick={handleEditSave} disabled={editBusy} className={`px-5 py-2.5 rounded-lg text-xs font-bold text-white transition-colors ${editBusy ? 'bg-slate-300 cursor-not-allowed' : 'bg-brand-600 hover:bg-brand-700'}`}>
                          {editBusy ? 'Saving...' : 'Save Changes'}
                        </button>
                        <span className="text-[11px] text-slate-400">Future expense claims use the corrected name and route to the manager email above; claims already submitted keep what they were submitted with.</span>
                      </div>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      </>
      )}
    </div>
  );
};

export default AdminDashboard;
