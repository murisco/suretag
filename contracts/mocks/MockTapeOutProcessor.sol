// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockTapeOutProcessor {
    bool public shouldRevert;
    bool public malformed;

    function configure(bool shouldRevert_, bool malformed_) external {
        shouldRevert = shouldRevert_;
        malformed = malformed_;
    }

    function eval(uint256, bytes calldata inputs) external view returns (bytes memory outputs) {
        require(!shouldRevert, "mock processor unavailable");
        if (malformed) return hex"0001";
        uint8 mask = uint8(inputs[0]);
        return (mask & 0x03) == 0x03 ? hex"01" : hex"00";
    }
}
