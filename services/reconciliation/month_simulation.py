#!/usr/bin/env python3
"""Uji rekonsiliasi keuangan satu bulan data sintetis (T9.12).

Skrip ini menjalankan simulasi double-entry satu bulan dengan aturan yang sama
dengan API: jurnal wajib seimbang, dimensi dana mengikuti tipe akun, kas fisik
disesuaikan lewat jurnal penyesuaian, pinjaman antar-dana direkonsiliasi
terhadap sisa kontrak, dan periode tertutup menolak posting baru.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta


class LedgerError(Exception):
    pass


@dataclass(frozen=True)
class Account:
    code: str
    kind: str  # asset | liability | equity | revenue | expense
    is_cash: bool = False


@dataclass(frozen=True)
class Line:
    account: str
    fund: str | None
    debit: int
    credit: int


@dataclass
class Entry:
    entry_date: date
    description: str
    source_type: str
    lines: list[Line]


@dataclass
class Ledger:
    accounts: dict[str, Account]
    funds: set[str]
    entries: list[Entry] = field(default_factory=list)
    closed_periods: set[str] = field(default_factory=set)

    @staticmethod
    def period_key(day: date) -> str:
        return day.strftime("%Y-%m")

    def post(
        self,
        day: date,
        description: str,
        source_type: str,
        lines: list[Line],
    ) -> None:
        if self.period_key(day) in self.closed_periods:
            raise LedgerError("PERIOD_CLOSED")
        if len(lines) < 2:
            raise LedgerError("MIN_TWO_LINES")
        debit = 0
        credit = 0
        for line in lines:
            account = self.accounts.get(line.account)
            if account is None:
                raise LedgerError("ACCOUNT_NOT_FOUND")
            if not ((line.debit > 0 and line.credit == 0) or (line.credit > 0 and line.debit == 0)):
                raise LedgerError("ONE_SIDE_LINE")
            if account.kind in ("revenue", "expense", "equity") and line.fund is None:
                raise LedgerError("FUND_REQUIRED")
            if account.kind in ("asset", "liability") and line.fund is not None:
                raise LedgerError("FUND_NOT_ALLOWED")
            if line.fund is not None and line.fund not in self.funds:
                raise LedgerError("FUND_NOT_FOUND")
            debit += line.debit
            credit += line.credit
        if debit != credit:
            raise LedgerError("JOURNAL_NOT_BALANCED")
        self.entries.append(Entry(day, description, source_type, lines))

    def account_balances(self, as_of: date | None = None) -> dict[str, int]:
        totals: dict[str, int] = {code: 0 for code in self.accounts}
        for entry in self.entries:
            if as_of is not None and entry.entry_date > as_of:
                continue
            for line in entry.lines:
                kind = self.accounts[line.account].kind
                if kind == "asset" or kind == "expense":
                    totals[line.account] += line.debit - line.credit
                else:
                    totals[line.account] += line.credit - line.debit
        return totals

    def fund_balances(self, as_of: date | None = None) -> dict[str, int]:
        totals: dict[str, int] = {fund: 0 for fund in self.funds}
        for entry in self.entries:
            if as_of is not None and entry.entry_date > as_of:
                continue
            for line in entry.lines:
                if line.fund is not None:
                    totals[line.fund] += line.credit - line.debit
        return totals

    def total_debit_credit(self, period: str) -> tuple[int, int]:
        debit = 0
        credit = 0
        for entry in self.entries:
            if self.period_key(entry.entry_date) != period:
                continue
            for line in entry.lines:
                debit += line.debit
                credit += line.credit
        return debit, credit


def rp(value: int) -> str:
    return f"Rp {value:,}".replace(",", ".")


def run_month() -> None:
    ledger = Ledger(
        accounts={
            "KAS_TU": Account("KAS_TU", "asset", is_cash=True),
            "BANK_UTAMA": Account("BANK_UTAMA", "asset", is_cash=True),
            "LIAB_KREDIT_SISWA": Account("LIAB_KREDIT_SISWA", "liability"),
            "EKUITAS_DANA": Account("EKUITAS_DANA", "equity"),
            "PENDAPATAN_DANA": Account("PENDAPATAN_DANA", "revenue"),
            "BEBAN_OPERASIONAL": Account("BEBAN_OPERASIONAL", "expense"),
            "BEBAN_KEGIATAN": Account("BEBAN_KEGIATAN", "expense"),
            "BEBAN_KONSUMSI": Account("BEBAN_KONSUMSI", "expense"),
            "BEBAN_LAIN": Account("BEBAN_LAIN", "expense"),
        },
        funds={"INFAQ", "PENGEMBANGAN", "DIKTAT", "KESISWAAN"},
    )
    start = date(2027, 1, 1)
    period = "2027-01"

    ledger.post(
        start,
        "Saldo awal cutover",
        "opening",
        [
            Line("KAS_TU", None, 10_000_000, 0),
            Line("BANK_UTAMA", None, 5_000_000, 0),
            Line("PENDAPATAN_DANA", "INFAQ", 0, 10_000_000),
            Line("PENDAPATAN_DANA", "PENGEMBANGAN", 0, 5_000_000),
        ],
    )

    for offset in range(30):
        day = start + timedelta(days=offset)
        tuition = 300_000 + (offset % 5) * 50_000
        ledger.post(
            day,
            f"Pembayaran SPP hari {offset + 1}",
            "payment",
            [
                Line("KAS_TU", None, tuition, 0),
                Line("PENDAPATAN_DANA", "INFAQ", 0, tuition),
            ],
        )
        if offset % 3 == 0:
            ledger.post(
                day,
                f"Pembayaran pengembangan hari {offset + 1}",
                "payment",
                [
                    Line("BANK_UTAMA", None, 150_000, 0),
                    Line("PENDAPATAN_DANA", "PENGEMBANGAN", 0, 150_000),
                ],
            )
        if offset % 5 == 0:
            ledger.post(
                day,
                f"Operasional hari {offset + 1}",
                "expense",
                [
                    Line("BEBAN_OPERASIONAL", "INFAQ", 100_000, 0),
                    Line("KAS_TU", None, 0, 100_000),
                ],
            )
            ledger.post(
                day,
                f"Kegiatan hari {offset + 1}",
                "expense",
                [
                    Line("BEBAN_KEGIATAN", "PENGEMBANGAN", 75_000, 0),
                    Line("BANK_UTAMA", None, 0, 75_000),
                ],
            )

    ledger.post(
        start + timedelta(days=9),
        "Pembayaran lebih siswa",
        "payment",
        [
            Line("BANK_UTAMA", None, 600_000, 0),
            Line("PENDAPATAN_DANA", "INFAQ", 0, 500_000),
            Line("LIAB_KREDIT_SISWA", None, 0, 100_000),
        ],
    )

    loan_principal = 2_000_000
    loan_repayment = 500_000
    ledger.post(
        start + timedelta(days=14),
        "Pencairan pinjaman antar-dana",
        "loan",
        [
            Line("EKUITAS_DANA", "INFAQ", loan_principal, 0),
            Line("EKUITAS_DANA", "PENGEMBANGAN", 0, loan_principal),
        ],
    )
    ledger.post(
        start + timedelta(days=24),
        "Angsuran pinjaman antar-dana",
        "loan_repayment",
        [
            Line("EKUITAS_DANA", "PENGEMBANGAN", loan_repayment, 0),
            Line("EKUITAS_DANA", "INFAQ", 0, loan_repayment),
        ],
    )

    closing_day = start + timedelta(days=29)
    book_cash = ledger.account_balances(closing_day)
    physical_cash = {
        "KAS_TU": book_cash["KAS_TU"] - 75_000,
        "BANK_UTAMA": book_cash["BANK_UTAMA"] + 20_000,
    }
    for account, physical in physical_cash.items():
        difference = physical - book_cash[account]
        if difference == 0:
            continue
        amount = abs(difference)
        lines = (
            [
                Line("EKUITAS_DANA", "INFAQ", amount, 0),
                Line(account, None, 0, amount),
            ]
            if difference < 0
            else [
                Line(account, None, amount, 0),
                Line("EKUITAS_DANA", "INFAQ", 0, amount),
            ]
        )
        ledger.post(
            closing_day,
            f"Penyesuaian kas {account}",
            "adjustment",
            lines,
        )

    ledger.closed_periods.add(period)
    try:
        ledger.post(
            closing_day,
            "Posting setelah tutup buku",
            "adjustment",
            [
                Line("KAS_TU", None, 1, 0),
                Line("PENDAPATAN_DANA", "INFAQ", 0, 1),
            ],
        )
        raise AssertionError("posting pada periode tertutup seharusnya ditolak")
    except LedgerError as error:
        assert str(error) == "PERIOD_CLOSED"

    for entry in ledger.entries:
        assert sum(line.debit for line in entry.lines) == sum(
            line.credit for line in entry.lines
        ), f"jurnal tidak seimbang: {entry.description}"
    period_debit, period_credit = ledger.total_debit_credit(period)
    assert period_debit == period_credit

    balances = ledger.account_balances()
    assert balances["KAS_TU"] == physical_cash["KAS_TU"]
    assert balances["BANK_UTAMA"] == physical_cash["BANK_UTAMA"]

    assets = balances["KAS_TU"] + balances["BANK_UTAMA"]
    liabilities = balances["LIAB_KREDIT_SISWA"]
    funds = ledger.fund_balances()
    equity = sum(funds.values())
    assert assets == liabilities + equity, "neraca tidak seimbang"

    loan_funds = {"INFAQ": 0, "PENGEMBANGAN": 0}
    for entry in ledger.entries:
        if entry.source_type not in ("loan", "loan_repayment"):
            continue
        for line in entry.lines:
            if line.fund in loan_funds:
                loan_funds[line.fund] += line.credit - line.debit
    outstanding = loan_principal - loan_repayment
    assert -loan_funds["INFAQ"] == outstanding
    assert loan_funds["PENGEMBANGAN"] == outstanding

    print("Rekonsiliasi 1 bulan data sintetis: OK")
    print(f"- Jurnal: {len(ledger.entries)} entri, debit = kredit = {rp(period_debit)}")
    print(
        "- Kas sistem = kas fisik: "
        + ", ".join(f"{name} {rp(value)}" for name, value in physical_cash.items())
    )
    print(
        f"- Neraca: aset {rp(assets)} = liabilitas {rp(liabilities)} + ekuitas {rp(equity)}"
    )
    print(f"- Pinjaman outstanding: {rp(outstanding)} cocok dengan jurnal")
    print("- Periode tertutup menolak posting baru")


if __name__ == "__main__":
    run_month()
