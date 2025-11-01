/* global BigInt */
import React, { useState } from 'react';
import { ethers } from 'ethers';
import { abi, bytecode } from './contract/data';
import { generateSalt, createCommitment } from './utils';
import './App.css';

const moves = [
  { value: 1, name: 'Rock', beats: ['Scissors', 'Lizard'] },
  { value: 2, name: 'Paper', beats: ['Rock', 'Spock'] },
  { value: 3, name: 'Scissors', beats: ['Paper', 'Lizard'] },
  { value: 4, name: 'Spock', beats: ['Rock', 'Scissors'] },
  { value: 5, name: 'Lizard', beats: ['Paper', 'Spock'] }
];

export default function App() {
  const [signer, setSigner] = useState(null);
  const [account, setAccount] = useState('');
  const [network, setNetwork] = useState(null);
  const [contractAddress, setContractAddress] = useState('');
  const [status, setStatus] = useState('');
  const [connected, setConnected] = useState(false);

  const connectWallet = async () => {
    if (!window.ethereum) {
      setStatus('Please install MetaMask');
      return;
    }
    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      await window.ethereum.request({ method: 'eth_requestAccounts' });
      const s = await provider.getSigner();
      const addr = await s.getAddress();
      const net = await provider.getNetwork();

      console.log('signer', s, 'addr', addr, 'net', net);
      setSigner(s);
      setAccount(addr);
      setNetwork(net);
      setConnected(true);
      if (net?.chainId && Number(net.chainId) !== 11155111) {
        setStatus('Warning: switch MetaMask to Sepolia (chainId 11155111)');
      } else {
        setStatus('Connected to wallet on Sepolia');
      }
    } catch (e) {
      setStatus('Error connecting: ' + (e?.message || e));
    }
  };


  const createGame = async () => {
    const moveInput = prompt('Select your move (1=Rock, 2=Paper, 3=Scissors, 4=Spock, 5=Lizard):');
    const move = parseInt(moveInput);
    if (!move || move < 1 || move > 5) {
      setStatus('Invalid move');
      return;
    }

    const opponent = prompt('Enter opponent address:');
    if (!ethers.isAddress(opponent)) {
      setStatus('Invalid opponent address');
      return;
    }

    const stakeEth = prompt('Enter stake amount in ETH (e.g., 0.01):');
    if (!stakeEth || Number.isNaN(Number(stakeEth)) || Number(stakeEth) <= 0) {
      setStatus('Invalid stake');
      return;
    }

    const stakeWei = ethers.parseEther(stakeEth);
    const salt = generateSalt();
    const commitment = createCommitment(move, salt);

    try {
      setStatus('Deploying contract...');
      const factory = new ethers.ContractFactory(abi, bytecode, signer);
      const deployed = await factory.deploy(commitment, opponent, { value: stakeWei });
      await deployed.waitForDeployment();
      const addr = await deployed.getAddress();

      localStorage.setItem('rps_creator', JSON.stringify({ move, salt: salt.toString(), stake: stakeWei.toString(), contractAddress: addr }));

      setContractAddress(addr);
      setStatus(`Game created and contract deployed at ${addr}. Ask player 2 to join.`);
    } catch (e) {
      setStatus('Deploy error: ' + (e?.message || e));
    }
  };

  const joinGame = async () => {
    if (!signer) return;

    const addr = prompt('Enter contract address to join:');
    if (!ethers.isAddress(addr)) {
      setStatus('Invalid contract address');
      return;
    }
    const moveInput = prompt('Select your move (1=Rock, 2=Paper, 3=Scissors, 4=Spock, 5=Lizard):');
    const move = parseInt(moveInput);
    if (!move || move < 1 || move > 5) {
      setStatus('Invalid move');
      return;
    }

    try {
      const instance = new ethers.Contract(addr, abi, signer);
      const designatedJ2 = await instance.j2();
      const myAddr = await signer.getAddress();
      if (designatedJ2.toLowerCase() !== myAddr.toLowerCase()) {
        setStatus('This contract is not assigned to your address as j2. Aborting.');
        return;
      }
      const stake = await instance.stake();
      setStatus(`Joining with stake ${ethers.formatEther(stake)} ETH...`);
      const tx = await instance.play(move, { value: stake });
      await tx.wait();
      setContractAddress(addr);
      setStatus('Joined successfully. Waiting for player 1 to reveal.');
    } catch (e) {
      setStatus('Join error: ' + (e?.message || e));
    }
  };

  const reveal = async () => {
    if (!signer) return;

    const saved = localStorage.getItem('rps_creator');
    if (!saved) {
      setStatus('No creator data found on this device.');
      return;
    }
    const { move, salt, contractAddress: addr } = JSON.parse(saved);
    if (!ethers.isAddress(addr)) {
      setStatus('Saved contract address invalid.');
      return;
    }

    try {
      const instance = new ethers.Contract(addr, abi, signer);
      
      const j1Addr = await instance.j1();
      const myAddr = await signer.getAddress();
      if (j1Addr.toLowerCase() !== myAddr.toLowerCase()) {
        setStatus('Only the original creator (j1) can reveal. Wrong account.');
        return;
      }
      const c2 = await instance.c2();
      if (Number(c2) === 0) {
        setStatus('J2 has not played yet. Cannot reveal.');
        return;
      }
      
      const onchainC1Hash = await instance.c1Hash();
      const localHash = createCommitment(Number(move), BigInt(salt));
      if (onchainC1Hash.toLowerCase() !== localHash.toLowerCase()) {
        setStatus('Commitment mismatch: move/salt do not match the on-chain commitment.');
        return;
      }
      setStatus('Revealing move...');
      const tx = await instance.solve(move, salt);
      await tx.wait();
      setStatus('Revealed. Contract distributed stakes.');
      localStorage.removeItem('rps_creator');
    } catch (e) {
      setStatus('Reveal error: ' + (e?.message || e));
    }
  };

  const checkTimeout = async () => {
    try {
      const addr = contractAddress || prompt('Enter contract address:');
      if (!ethers.isAddress(addr)) {
        setStatus('Invalid contract address');
        return;
      }
      const instance = new ethers.Contract(addr, abi, signer);
      const last = await instance.lastAction();
      const timeout = await instance.TIMEOUT();
      const c2 = await instance.c2();
      const now = Math.floor(Date.now() / 1000);

      if (now <= Number(last) + Number(timeout)) {
        const left = Number(last) + Number(timeout) - now;
        setStatus(`No timeout yet. ${Math.floor(left / 60)}m ${left % 60}s remaining.`);
        return;
      }

      if (Number(c2) === 0) {
        setStatus('Calling j2Timeout (J2 never played)...');
        const tx = await instance.j2Timeout();
        await tx.wait();
        setStatus('Timeout executed. J1 recovered stake.');
      } else {
        setStatus('Calling j1Timeout (J1 did not reveal)...');
        const tx = await instance.j1Timeout();
        await tx.wait();
        setStatus('Timeout executed. J2 recovered stake.');
      }
    } catch (e) {
      setStatus('Timeout error: ' + (e?.message || e));
    }
  };

  const exportSecret = () => {
    try {
      const saved = localStorage.getItem('rps_creator');
      if (!saved) { setStatus('Nothing to export (only J1 after create).'); return; }
      const blob = new Blob([saved], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'rps_secret_backup.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatus('Secret exported. Keep it private until reveal.');
    } catch (e) {
      setStatus('Export error: ' + (e?.message || e));
    }
  }

  return (
    <div className="App">
      <header className="App-header">
        <h1>Rock Paper Scissors Spock Lizard</h1>
        <p>Web3 Game on Ethereum (Sepolia network)</p>
      </header>

      <main>
        {!connected ? (
          <button className="connect-btn" onClick={connectWallet}>Connect Wallet</button>
        ) : (
          <div className="game-container">
            <div className="wallet-info">
              <p>Connected: {account.substring(0, 6)}...{account.substring(38)}</p>
              <p>Network: {network?.name || 'Unknown'}</p>
              <p>Contract: {contractAddress ? (contractAddress.substring(0,6)+"..."+contractAddress.substring(38)) : 'Not deployed/connected'}</p>
            </div>

            <div className="controls">
              <button className="btn" onClick={createGame}>Create & Deploy Game</button>
              <button className="btn" onClick={joinGame}>Join Game</button>
              <button className="btn" onClick={reveal}>Reveal Move (J1)</button>
              <button className="btn" onClick={checkTimeout}>Check Timeout</button>
              <button className="btn" onClick={exportSecret}>Export Secret (J1)</button>
            </div>

            <div className="status"><p>{status || 'Ready'}</p></div>

            <div className="info">
              <h2>How it works</h2>
              <p><strong>Player 1:</strong> Chooses move, generates commit (move+salt), deploys contract with opponent and stakes ETH.</p>
              <p><strong>Player 2:</strong> Joins by paying the same stake and choosing a move.</p>
              <p><strong>Player 1:</strong> Reveals move+salt. Contract pays winner or splits on tie.</p>
              <p><strong>Timeouts:</strong> 5 minutes after last action for safety.</p>
            </div>

            <div className="moves">
              <h2>Moves</h2>
              <ul>
                {moves.map(m => (
                  <li key={m.value}><strong>{m.name}</strong>: Beats {m.beats.join(', ')}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}