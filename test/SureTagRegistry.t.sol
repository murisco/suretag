// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SureTagRegistry} from "../contracts/SureTagRegistry.sol";

interface VmTest {
    function etch(address target, bytes calldata code) external;
    function warp(uint256 timestamp) external;
    function prank(address sender) external;
}

contract MockTapeOutAnd {
    function eval(uint256, bytes calldata inputs) external pure returns (bytes memory) {
        uint8 mask = uint8(inputs[0]);
        bytes memory output = new bytes(1);
        output[0] = (mask & 0x03) == 0x03 ? bytes1(0x01) : bytes1(0x00);
        return output;
    }
}

contract MockTapeOutMalformed {
    function eval(uint256, bytes calldata) external pure returns (bytes memory) {
        return hex"0001";
    }
}

contract SureTagRegistryTest {
    VmTest private constant vm = VmTest(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant PROCESSOR = 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF;
    address private constant SELLER = address(0xBEEF);
    address private constant OWNER = address(0xCAFE);
    bytes32 private constant PRODUCT = keccak256("STG-TEST-001");

    SureTagRegistry private registry;

    function setUp() public {
        MockTapeOutAnd mock = new MockTapeOutAnd();
        vm.etch(PROCESSOR, address(mock).code);
        vm.warp(1_800_000_000);
        registry = new SureTagRegistry();
    }

    function register(uint64 expiry) internal {
        vm.prank(SELLER);
        registry.registerWarranty(PRODUCT, OWNER, uint64(block.timestamp - 100), expiry, keccak256("metadata"));
    }

    function testActiveClaimUsesCircuitAndApproves() public {
        register(uint64(block.timestamp + 1000));
        vm.prank(OWNER);
        bool approved = registry.submitClaim(PRODUCT, keccak256("evidence"));
        require(approved, "active warranty should pass AND circuit");
        require(registry.getClaimCount(PRODUCT) == 1, "claim should be stored");
        SureTagRegistry.Claim memory claim = registry.getClaim(PRODUCT, 0);
        require(claim.approved && claim.circuitHealthy, "claim replay data should be stored");
        require(claim.inputMask == 3 && claim.circuitOutput.length == 1 && claim.circuitOutput[0] == 0x01, "circuit receipt mismatch");
    }

    function testExpiredClaimIsDeniedByCircuit() public {
        register(uint64(block.timestamp - 1));
        vm.prank(OWNER);
        bool approved = registry.submitClaim(PRODUCT, keccak256("evidence"));
        require(!approved, "expired warranty must fail AND circuit");
        SureTagRegistry.Claim memory claim = registry.getClaim(PRODUCT, 0);
        require(!claim.approved && claim.circuitHealthy, "denial should be replayable");
        require(claim.inputMask == 1 && claim.circuitOutput[0] == 0x00, "expired input/output mismatch");
    }

    function testMalformedCircuitResponseFailsClosed() public {
        MockTapeOutMalformed malformed = new MockTapeOutMalformed();
        vm.etch(PROCESSOR, address(malformed).code);
        register(uint64(block.timestamp + 1000));
        vm.prank(OWNER);
        bool approved = registry.submitClaim(PRODUCT, keccak256("evidence"));
        require(!approved, "malformed TapeOut response must not approve");
        SureTagRegistry.Claim memory claim = registry.getClaim(PRODUCT, 0);
        require(!claim.approved && !claim.circuitHealthy, "malformed response must be unhealthy");
    }
}
