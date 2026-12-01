// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SureTagRegistry} from "../contracts/SureTagRegistry.sol";

interface VmDeploy {
    function envUint(string calldata name) external returns (uint256);
    function startBroadcast(uint256 privateKey) external;
    function stopBroadcast() external;
}

contract DeploySureTagRegistry {
    VmDeploy private constant vm = VmDeploy(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external returns (SureTagRegistry registry) {
        require(block.chainid == 196, "Deploy only to X Layer mainnet (196)");
        uint256 privateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        vm.startBroadcast(privateKey);
        registry = new SureTagRegistry();
        vm.stopBroadcast();
    }
}
