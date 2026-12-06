import { getAddress, type Address } from "viem";
import record from "../../../deployments/aevum-testnet.json";

/**
 * Where Campaign lives on Aevum testnet. This is the only place the app learns it: straight from
 * the deploy record that `pnpm example campaign-demo record-deploy` wrote and checked over RPC.
 */
if (record.chainId !== 44005) throw new Error(`deployments/aevum-testnet.json is for chain ${record.chainId}, expected 44005`);

export const campaignDeployment: { chainId: number; address: Address; deployBlock: bigint; deployTx: string; deployCommit: string } = {
  chainId: record.chainId,
  address: getAddress(record.contract.address),
  deployBlock: BigInt(record.contract.deployBlock),
  deployTx: record.contract.deployTx,
  deployCommit: record.contract.deployCommit,
};
