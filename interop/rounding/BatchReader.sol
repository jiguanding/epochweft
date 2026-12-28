// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// Local observer for the pinned reference fixture. No external assets.
interface Reads {
    function claimDeposit(uint256 id, uint256 assets, address receiver, address controller) external returns (uint256);
    function claimableDepositRequest(uint256 id, address controller) external view returns (uint256);
    function balanceOf(address receiver) external view returns (uint256);
}

contract BatchReader {
    function observe(Reads vault, Reads shares, address receiver) external returns (uint256[9] memory readings) {
        uint256[3] memory ids = [uint256(9), 7, 9];
        for (uint256 i = 0; i < ids.length; ++i) {
            vault.claimDeposit(ids[i], 5, receiver, msg.sender);
            readings[3 * i] = vault.claimableDepositRequest(7, msg.sender);
            readings[3 * i + 1] = vault.claimableDepositRequest(9, msg.sender);
            readings[3 * i + 2] = shares.balanceOf(receiver);
        }
    }

    function observeFive(Reads vault, Reads shares, address receiver, uint256[5] calldata ids)
        external returns (uint256[20] memory readings)
    {
        for (uint256 i = 0; i < ids.length; ++i) {
            vault.claimDeposit(ids[i], 5, receiver, msg.sender);
            readings[4 * i] = vault.claimableDepositRequest(7, msg.sender);
            readings[4 * i + 1] = vault.claimableDepositRequest(9, msg.sender);
            readings[4 * i + 2] = vault.claimableDepositRequest(11, msg.sender);
            readings[4 * i + 3] = shares.balanceOf(receiver);
        }
    }
}
