import { ethers, } from 'ethers';

export const generateSalt = () => ethers.toBigInt(ethers.hexlify(ethers.randomBytes(32)));

export const createCommitment = (move, salt) => ethers.solidityPackedKeccak256(['uint8', 'uint256'], [move, salt]);