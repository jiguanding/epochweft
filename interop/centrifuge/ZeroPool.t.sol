// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {VaultBaseTest} from "test/integration/vaults/VaultBaseTest.sol";
import {AsyncVault} from "src/vaults/AsyncVault.sol";

interface ShareBalance {
    function balanceOf(address) external view returns (uint256);
}

/// @dev Run only in the pinned Centrifuge test environment. Check the request
/// logs separately from the claim window delimited by the two observations.
contract ZeroPool is VaultBaseTest {
    address private constant ALICE = address(0xa11ce);
    address private constant BOB = address(0xb0b);

    event PoolReading(address vault, uint256 alice, uint256 bob, uint256 shares, uint256 probe);

    function observe(AsyncVault v, uint256 expected, uint256 delivered) private {
        uint256 alicePool = v.claimableDepositRequest(0, ALICE);
        uint256 bobPool = v.claimableDepositRequest(0, BOB);
        uint256 shares = ShareBalance(address(v.share())).balanceOf(BOB);
        uint256 probe = v.claimableDepositRequest(97, ALICE);
        assertEq(alicePool, expected);
        assertEq(bobPool, 17000000);
        assertEq(shares, delivered);
        // This read aliases the pool. No request with ID 97 was made.
        assertEq(probe, alicePool);
        emit PoolReading(address(v), alicePool, bobPool, shares, probe);
    }

    function testEpochWeftControllerPool() public {
        (, address deployed,) = deploySimpleVault(asyncVaultFactory);
        AsyncVault v = AsyncVault(deployed);
        deposit(deployed, ALICE, 40000000, false);
        deposit(deployed, BOB, 17000000, false);
        deposit(deployed, ALICE, 60000000, false);
        vm.prank(ALICE);
        assertTrue(v.setOperator(address(this), true));

        observe(v, 100000000, 0);
        assertEq(v.deposit(30000000, BOB, ALICE), 30000000);
        assertEq(v.mint(25000000, BOB, ALICE), 25000000);
        observe(v, 45000000, 55000000);
    }
}
