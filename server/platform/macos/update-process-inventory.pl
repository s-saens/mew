# Read KERN_PROCARGS2 with the system Perl so paths and argv retain their boundaries.
# ps's flattened command line cannot distinguish an executable from text in an argument.
use strict;
use warnings;
use JSON::PP;
use Encode qw(decode);

sub process_image {
    my ($pid) = @_;
    # proc_info(PROC_INFO_CALL_PIDINFO, PROC_PIDTBSDINFO) returns proc_bsdinfo.
    # Its effective uid is the sixth 32-bit field; its last two uint64 fields identify birth down to microseconds.
    my $info = "\0" x 1024;
    my $size = syscall(336, 2, $pid, 3, 0, $info, length($info));
    return unless $size >= 136 && unpack('@20L', $info) == $>;
    my ($seconds, $usec) = unpack('Q2', substr($info, $size - 16, 16));
    my $start = "$seconds.$usec";
    # Darwin sysctl({ CTL_KERN, KERN_PROCARGS2, pid }, 3, buffer, &size, NULL, 0).
    my $mib = pack('i3', 1, 49, $pid);
    my $buffer = "\0" x (1024 * 1024);
    my $length = pack('J', length($buffer));
    return unless syscall(202, $mib, 3, $buffer, $length, 0, 0) == 0;
    my $data = substr($buffer, 0, unpack('J', $length));
    my $argc = unpack('i', substr($data, 0, 4));
    my ($image, $arguments) = substr($data, 4) =~ /^([^\0]+)\0+(.+)$/s;
    return unless $image && $argc > 0;
    my @args = split(/\0/, $arguments, 7);
    splice(@args, $argc) if @args > $argc;
    splice(@args, 6) if @args > 6;
    return (decode('UTF-8', $image), [map { decode('UTF-8', $_) } @args], $start);
}

die 'Cannot inspect Darwin process arguments' unless (process_image($$))[0];
local $ENV{LC_ALL} = 'C';
my @selection = @ARGV ? ('-p', int($ARGV[0])) : ('-U', $>);
open(my $ps, '-|', '/bin/ps', @selection, '-o', 'pid=') or die 'Cannot read process list';
my @rows;
while (<$ps>) {
    next unless /^\s*(\d+)\s*$/;
    my $pid = $1;
    my ($image, $args, $start) = process_image($pid);
    push(@rows, { pid => 0+$pid, start => $start, executable => $image, args => $args }) if $image;
}
close($ps);
die 'Cannot read process list' if $? && !@ARGV;
print encode_json(\@rows);
