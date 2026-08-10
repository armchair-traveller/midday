export type Transaction = {
  date: string;
  description?: string;
  counterparty?: string;
  amount: string;
  balance?: string;
  teamId: string;
  bankAccountId: string;
  currency: string;
};
